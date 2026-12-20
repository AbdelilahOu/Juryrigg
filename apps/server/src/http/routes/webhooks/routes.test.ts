import { getIncidentById } from "@Juryrigg/api/modules/incidents/incidents.service";
import { createServiceMapping } from "@Juryrigg/api/modules/service-mappings/service-mappings.service";
import {
  createInMemoryDedupKv,
  createInMemoryTestDb,
  type InMemoryDedupKv,
  type InMemoryTestDb,
} from "@Juryrigg/api/testing";
import { evlog, type EvlogVariables } from "evlog/hono";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { createCsrfGuard } from "../../middleware/csrf";
import { initServerLogger } from "../../middleware/logging";
import { createWebhookRoutes } from "./routes";
import {
  CLOUDFLARE_HMAC_SIGNATURE_HEADER,
  CLOUDFLARE_SHARED_SECRET_HEADER,
  createSha256Signature,
  GITHUB_SIGNATURE_HEADER,
} from "./verify";

const TEST_CF_SECRET = "test-cf-logpush-secret-value";
const TEST_GH_SECRET = "test-github-webhook-secret-value";

describe("webhook ingestion routes", () => {
  let testDb: InMemoryTestDb;
  let kv: InMemoryDedupKv;
  let triggeredWorkflows: Array<{ id: string; params: { incidentId: string } }>;
  let app: Hono<EvlogVariables>;

  beforeEach(async () => {
    initServerLogger();
    testDb = await createInMemoryTestDb();
    kv = createInMemoryDedupKv();
    triggeredWorkflows = [];

    app = new Hono<EvlogVariables>();
    app.use(evlog());
    app.use(
      "/*",
      createCsrfGuard({
        trustedOrigins: ["http://localhost:3001"],
      }),
    );
    app.route(
      "/webhooks",
      createWebhookRoutes({
        getDb: () => testDb.db,
        getDedupKv: () => kv,
        getCloudflareSecret: () => TEST_CF_SECRET,
        getGitHubSecret: () => TEST_GH_SECRET,
        getIncidentWorkflow: () => ({
          async create(options) {
            triggeredWorkflows.push(options);
            return { id: options.id };
          },
        }),
      }),
    );
  });

  afterEach(() => {
    testDb.close();
  });

  async function seedMapping(overrides?: {
    userId?: string;
    serviceName?: string;
    githubOwner?: string;
    githubRepo?: string;
    enabled?: boolean;
  }) {
    return createServiceMapping(testDb.db, overrides?.userId ?? "test-user-owner", {
      serviceName: overrides?.serviceName ?? "checkout-worker",
      githubOwner: overrides?.githubOwner ?? "acme",
      githubRepo: overrides?.githubRepo ?? "checkout",
      defaultBranch: "main",
      enabled: overrides?.enabled ?? true,
    });
  }

  describe("POST /webhooks/cloudflare", () => {
    const actionablePayload = {
      scriptName: "checkout-worker",
      outcome: "exception",
      eventTimestampMs: 1_760_000_000_000,
      exceptions: [
        {
          name: "TypeError",
          message: "Cannot read properties of undefined (reading 'total') req_abc123456",
          stack:
            "TypeError: Cannot read properties of undefined\n    at calculateTotal (https://checkout.example.test/index.a1b2c3d4.js:42:12)",
          timestampMs: 1_760_000_000_000,
        },
      ],
      logs: [],
    };

    it("rejects missing or invalid signatures with 401 without requiring Origin", async () => {
      const body = JSON.stringify(actionablePayload);

      const missingRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      expect(missingRes.status).toBe(401);

      const badSigRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: "sha256=" + "0".repeat(64),
        },
        body,
      });
      expect(badSigRes.status).toBe(401);
    });

    it("returns 200 ignored for non-actionable Cloudflare events", async () => {
      await seedMapping();
      const body = JSON.stringify({
        scriptName: "checkout-worker",
        outcome: "ok",
        eventTimestampMs: 1_760_000_000_000,
        exceptions: [],
        logs: [],
        event: { response: { status: 200 } },
      });

      const res = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_SHARED_SECRET_HEADER]: TEST_CF_SECRET,
        },
        body,
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        accepted: false,
        deduplicated: false,
        incidentId: null,
      });
      expect(triggeredWorkflows).toHaveLength(0);
    });

    it("returns 200 ignored when no enabled service_mapping matches", async () => {
      await seedMapping({ enabled: false });
      const body = JSON.stringify(actionablePayload);
      const sig = await createSha256Signature(body, TEST_CF_SECRET);

      const res = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: sig,
        },
        body,
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        accepted: false,
        deduplicated: false,
        incidentId: null,
      });
      expect(triggeredWorkflows).toHaveLength(0);
    });

    it("creates a new incident and suppresses duplicate storm deliveries via KV and D1", async () => {
      const mapping = await seedMapping();
      const firstBody = JSON.stringify(actionablePayload);
      const firstSig = await createSha256Signature(firstBody, TEST_CF_SECRET);

      const firstRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: firstSig,
        },
        body: firstBody,
      });

      expect(firstRes.status).toBe(200);
      const firstJson = (await firstRes.json()) as {
        accepted: boolean;
        deduplicated: boolean;
        incidentId: string | null;
      };
      expect(firstJson.accepted).toBe(true);
      expect(firstJson.deduplicated).toBe(false);
      expect(firstJson.incidentId).toBeTruthy();
      expect(triggeredWorkflows).toEqual([
        {
          id: firstJson.incidentId!,
          params: { incidentId: firstJson.incidentId! },
        },
      ]);

      // Second delivery with different volatile request ID and later timestamp hits KV dedup.
      const secondPayload = {
        ...actionablePayload,
        eventTimestampMs: 1_760_000_060_000,
        exceptions: [
          {
            ...actionablePayload.exceptions[0]!,
            message: "Cannot read properties of undefined (reading 'total') req_zzz999888",
            timestampMs: 1_760_000_060_000,
          },
        ],
      };
      const secondBody = JSON.stringify(secondPayload);
      const secondSig = await createSha256Signature(secondBody, TEST_CF_SECRET);

      const secondRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: secondSig,
        },
        body: secondBody,
      });

      expect(secondRes.status).toBe(200);
      expect(await secondRes.json()).toEqual({
        accepted: true,
        deduplicated: true,
        incidentId: firstJson.incidentId,
      });

      // Third delivery after KV expiry still deduplicates via active D1 incident.
      kv.clear();
      const thirdPayload = {
        ...secondPayload,
        eventTimestampMs: 1_760_000_120_000,
      };
      const thirdBody = JSON.stringify(thirdPayload);
      const thirdSig = await createSha256Signature(thirdBody, TEST_CF_SECRET);

      const thirdRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: thirdSig,
        },
        body: thirdBody,
      });

      expect(thirdRes.status).toBe(200);
      expect(await thirdRes.json()).toEqual({
        accepted: true,
        deduplicated: true,
        incidentId: firstJson.incidentId,
      });

      const persisted = await getIncidentById(testDb.db, mapping.userId, {
        id: firstJson.incidentId!,
      });

      expect(persisted).toBeDefined();
      expect(persisted.userId).toBe(mapping.userId);
      expect(persisted.serviceMappingId).toBe(mapping.id);
      expect(persisted.source).toBe("cloudflare_logpush");
      expect(persisted.occurrenceCount).toBe(3);
      expect(persisted.lastSeenAt.getTime()).toBe(1_760_000_120_000);
      // Duplicate KV and D1 deliveries must NOT trigger additional workflows.
      expect(triggeredWorkflows).toHaveLength(1);
    });

    it("returns 400 for malformed JSON or invalid schema when signature is valid", async () => {
      const malformed = "{not-json";
      const malformedSig = await createSha256Signature(malformed, TEST_CF_SECRET);

      const badJsonRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: malformedSig,
        },
        body: malformed,
      });
      expect(badJsonRes.status).toBe(400);

      const invalidSchemaBody = JSON.stringify({ unexpected: true });
      const invalidSchemaSig = await createSha256Signature(invalidSchemaBody, TEST_CF_SECRET);

      const badSchemaRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: invalidSchemaSig,
        },
        body: invalidSchemaBody,
      });
      expect(badSchemaRes.status).toBe(400);
    });
  });

  describe("POST /webhooks/github", () => {
    const failingCheckRunPayload = {
      action: "completed",
      check_run: {
        id: 9001,
        name: "typecheck",
        head_sha: "abcdef1234567890abcdef1234567890abcdef12",
        status: "completed",
        conclusion: "failure",
        completed_at: "2026-06-01T12:00:00Z",
        output: {
          title: "TS2322: Type string is not assignable to number",
          summary: "Typecheck failed in src/cart.ts",
          text: null,
        },
        pull_requests: [{ number: 42 }],
      },
      repository: {
        id: 101,
        name: "checkout",
        full_name: "acme/checkout",
        owner: { login: "acme" },
        default_branch: "main",
      },
    };

    it("rejects missing or invalid X-Hub-Signature-256 with 401", async () => {
      const body = JSON.stringify(failingCheckRunPayload);

      const res = await app.request("/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-event": "check_run",
          [GITHUB_SIGNATURE_HEADER]: "sha256=" + "f".repeat(64),
        },
        body,
      });

      expect(res.status).toBe(401);
    });

    it("returns 200 ignored for non-actionable GitHub events", async () => {
      await seedMapping();
      const body = JSON.stringify({ zen: "Keep it logically awesome." });
      const sig = await createSha256Signature(body, TEST_GH_SECRET);

      const res = await app.request("/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-event": "ping",
          "x-github-delivery": "delivery-1",
          [GITHUB_SIGNATURE_HEADER]: sig,
        },
        body,
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        accepted: false,
        deduplicated: false,
        incidentId: null,
      });
      expect(triggeredWorkflows).toHaveLength(0);
    });

    it("persists a new GitHub incident matched by repo and deduplicates repeats", async () => {
      const mapping = await seedMapping();
      const body = JSON.stringify(failingCheckRunPayload);
      const sig = await createSha256Signature(body, TEST_GH_SECRET);

      const firstRes = await app.request("/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-event": "check_run",
          "x-github-delivery": "delivery-2",
          [GITHUB_SIGNATURE_HEADER]: sig,
        },
        body,
      });

      expect(firstRes.status).toBe(200);
      const firstJson = (await firstRes.json()) as {
        accepted: boolean;
        deduplicated: boolean;
        incidentId: string | null;
      };
      expect(firstJson.accepted).toBe(true);
      expect(firstJson.deduplicated).toBe(false);
      expect(firstJson.incidentId).toBeTruthy();
      expect(triggeredWorkflows).toEqual([
        {
          id: firstJson.incidentId!,
          params: { incidentId: firstJson.incidentId! },
        },
      ]);

      const secondRes = await app.request("/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-event": "check_run",
          "x-github-delivery": "delivery-3",
          [GITHUB_SIGNATURE_HEADER]: sig,
        },
        body,
      });

      expect(secondRes.status).toBe(200);
      expect(await secondRes.json()).toEqual({
        accepted: true,
        deduplicated: true,
        incidentId: firstJson.incidentId,
      });

      const persisted = await getIncidentById(testDb.db, mapping.userId, {
        id: firstJson.incidentId!,
      });

      expect(persisted.userId).toBe(mapping.userId);
      expect(persisted.serviceMappingId).toBe(mapping.id);
      expect(persisted.source).toBe("github_webhook");
      expect(persisted.githubOwner).toBe("acme");
      expect(persisted.githubRepo).toBe("checkout");
      expect(persisted.prNumber).toBe(42);
      expect(persisted.occurrenceCount).toBe(2);
      // Workflow triggered only once on the initial non-deduplicated GitHub incident.
      expect(triggeredWorkflows).toEqual([
        {
          id: firstJson.incidentId!,
          params: { incidentId: firstJson.incidentId! },
        },
      ]);
    });
  });
});
