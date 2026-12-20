import {
  buildApprovalNonceKey,
  createInMemoryApprovalEmailPort,
  verifyApprovalToken,
  type ApprovalEmailPort,
} from "@Juryrigg/api/modules/approvals/index";
import {
  createInMemoryArtifactsReader,
  type ArtifactsReaderPort,
} from "@Juryrigg/api/modules/artifacts/index";
import { createFakeWorkersAi, type WorkersAiPort } from "@Juryrigg/api/modules/diagnosis/index";
import {
  getIncidentById,
  listIncidentDiagnoses,
} from "@Juryrigg/api/modules/incidents/incidents.service";
import {
  createInMemoryArtifactsWorkspace,
  createInMemoryGitHubPrPort,
  createInMemoryGitPatchRuntime,
} from "@Juryrigg/api/modules/patching/index";
import { createServiceMapping } from "@Juryrigg/api/modules/service-mappings/service-mappings.service";
import { appRouter } from "@Juryrigg/api/routers/index";
import {
  createInMemoryDedupKv,
  createInMemoryTestDb,
  type InMemoryDedupKv,
  type InMemoryTestDb,
} from "@Juryrigg/api/testing";
import { RPCHandler } from "@orpc/server/fetch";
import type { WorkflowStepEvent, WorkflowTimeoutDuration } from "cloudflare:workers";
import { createRequestLogger } from "evlog";
import { evlog, type EvlogVariables } from "evlog/hono";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("cloudflare:workers", () => ({
  WorkflowEntrypoint: class WorkflowEntrypoint {},
}));

import { CLEF_MODEL_ID, createInMemoryClefTriageFake, type ClefTriagePort } from "../adapters/clef";
import {
  EXECUTE_APPROVED_PATCH_STEP_NAME,
  HUMAN_APPROVAL_EVENT_TYPE,
  HUMAN_APPROVAL_STEP_NAME,
  RECORD_PATCH_RESULT_STEP_NAME,
  runIncidentWorkflowSteps,
  SEND_APPROVAL_EMAIL_STEP_NAME,
  type IncidentWorkflowPatchingDeps,
  type IncidentWorkflowResult,
  type IncidentWorkflowStep,
} from "../jobs/incident.workflow";
import { createCsrfGuard } from "./middleware/csrf";
import { EVLOG_REDACT_CONFIG, initServerLogger } from "./middleware/logging";
import { createApprovalRoutes } from "./routes/approvals/routes";
import { createWebhookRoutes } from "./routes/webhooks/routes";
import {
  CLOUDFLARE_HMAC_SIGNATURE_HEADER,
  createSha256Signature,
  GITHUB_SIGNATURE_HEADER,
} from "./routes/webhooks/verify";

const TRUSTED_ORIGIN = "https://app.example.test";
const BASE_URL = "https://server.example.test";
const TEST_CF_SECRET = "test-e2e-cf-logpush-secret-0123456789";
const TEST_GH_SECRET = "test-e2e-github-webhook-secret-0123456789";
const TEST_APPROVAL_SECRET = "test-e2e-approval-token-secret-0123456789";
const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

const INITIAL_CHECKOUT_SOURCE = [
  "export function calculateTotal(order?: { total: number }) {",
  "  return order.total;",
  "}",
  "",
].join("\n");

const VALID_UNIFIED_DIFF = [
  "--- a/src/checkout.ts",
  "+++ b/src/checkout.ts",
  "@@ -1,3 +1,3 @@",
  " export function calculateTotal(order?: { total: number }) {",
  "-  return order.total;",
  "+  return order?.total ?? 0;",
  " }",
].join("\n");

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface WorkflowInstanceRecord {
  id: string;
  incidentId: string;
  executedSteps: string[];
  paused: Deferred<void>;
  completed: Promise<IncidentWorkflowResult>;
  pendingEvent: {
    type: string;
    deferred: Deferred<unknown>;
  } | null;
  receivedEvents: Array<{ type: string; payload?: unknown }>;
}

/**
 * In-process workflow runtime bridging `createWebhookRoutes` (`create`) and
 * `createApprovalRoutes` (`get().sendEvent()`) directly to `runIncidentWorkflowSteps`.
 */
function createInMemoryWorkflowRuntime(options: {
  getDeps: (workflowInstanceId: string) => {
    db: InMemoryTestDb["db"];
    artifacts: ArtifactsReaderPort;
    ai: WorkersAiPort;
    clefTriage: ClefTriagePort;
    approvalEmail: ApprovalEmailPort;
    patching: IncidentWorkflowPatchingDeps;
  };
}) {
  const instances = new Map<string, WorkflowInstanceRecord>();
  const createdIds: string[] = [];

  const binding = {
    async create(createOptions: { id: string; params: { incidentId: string } }) {
      const workflowInstanceId = createOptions.id;
      createdIds.push(workflowInstanceId);

      const executedSteps: string[] = [];
      const paused = createDeferred<void>();

      const record: WorkflowInstanceRecord = {
        id: workflowInstanceId,
        incidentId: createOptions.params.incidentId,
        executedSteps,
        paused,
        completed: Promise.resolve(null as unknown as IncidentWorkflowResult),
        pendingEvent: null,
        receivedEvents: [],
      };

      const step: IncidentWorkflowStep = {
        async do<T extends Rpc.Serializable<T>>(
          name: string,
          callback: () => Promise<T>,
        ): Promise<T> {
          executedSteps.push(name);
          return callback();
        },
        async waitForEvent<T extends Rpc.Serializable<T>>(
          name: string,
          waitOptions: {
            type: string;
            timeout?: WorkflowTimeoutDuration | number;
          },
        ): Promise<WorkflowStepEvent<T>> {
          executedSteps.push(`waitForEvent:${name}`);
          const eventDeferred = createDeferred<unknown>();
          record.pendingEvent = {
            type: waitOptions.type,
            deferred: eventDeferred,
          };
          paused.resolve();

          const payload = await eventDeferred.promise;
          return {
            payload: payload as T,
            timestamp: FIXED_NOW,
            type: waitOptions.type,
          };
        },
      };

      const deps = options.getDeps(workflowInstanceId);
      record.completed = runIncidentWorkflowSteps(createOptions.params, step, {
        db: deps.db,
        artifacts: deps.artifacts,
        ai: deps.ai,
        clefTriage: deps.clefTriage,
        approvalEmail: deps.approvalEmail,
        approvalConfig: {
          from: "alerts@example.test",
          to: "oncall@example.test",
          baseUrl: BASE_URL,
          tokenSecret: TEST_APPROVAL_SECRET,
          tokenTtlSeconds: 7200,
        },
        patching: deps.patching,
        workflowInstanceId,
        now: () => FIXED_NOW,
      }).finally(() => {
        // Ensure waitUntilPaused resolves even when a workflow short-circuits/dismisses.
        paused.resolve();
      });

      instances.set(workflowInstanceId, record);
      return { id: workflowInstanceId };
    },

    async get(workflowInstanceId: string) {
      const record = instances.get(workflowInstanceId);
      if (!record) {
        throw new Error(`Workflow instance "${workflowInstanceId}" not found`);
      }
      return {
        async sendEvent(event: { type: string; payload?: unknown }) {
          record.receivedEvents.push(event);
          if (!record.pendingEvent) {
            throw new Error(`Workflow "${workflowInstanceId}" is not waiting for an event`);
          }
          if (record.pendingEvent.type !== event.type) {
            throw new Error(
              `Workflow "${workflowInstanceId}" expected event "${record.pendingEvent.type}", got "${event.type}"`,
            );
          }
          const pending = record.pendingEvent;
          record.pendingEvent = null;
          pending.deferred.resolve(event.payload);
        },
      };
    },
  };

  return {
    binding,
    instances,
    createdIds,
    async waitUntilPaused(id: string): Promise<WorkflowInstanceRecord> {
      const record = instances.get(id);
      if (!record) {
        throw new Error(`Workflow instance "${id}" not found`);
      }
      await record.paused.promise;
      return record;
    },
    async waitUntilComplete(id: string): Promise<IncidentWorkflowResult> {
      const record = instances.get(id);
      if (!record) {
        throw new Error(`Workflow instance "${id}" not found`);
      }
      return record.completed;
    },
  };
}

function extractApprovalTokens(emailText: string): { approveToken: string; rejectToken: string } {
  const approveMatch = emailText.match(
    /Approve Fix:\s+https:\/\/server\.example\.test\/approvals\/([^\s]+)/,
  );
  const rejectMatch = emailText.match(
    /Reject:\s+https:\/\/server\.example\.test\/approvals\/([^\s]+)/,
  );
  if (!approveMatch?.[1] || !rejectMatch?.[1]) {
    throw new Error("Expected approve and reject URLs in approval email text");
  }
  return {
    approveToken: decodeURIComponent(approveMatch[1]),
    rejectToken: decodeURIComponent(rejectMatch[1]),
  };
}

function buildCloudflareExceptionPayload(overrides?: {
  requestToken?: string;
  eventTimestampMs?: number;
  bundleHash?: string;
  message?: string;
}) {
  const requestToken = overrides?.requestToken ?? "req_abc123456";
  const eventTimestampMs = overrides?.eventTimestampMs ?? 1_760_000_000_000;
  const bundleHash = overrides?.bundleHash ?? "a1b2c3d4";
  const message =
    overrides?.message ?? `Cannot read properties of undefined (reading 'total') ${requestToken}`;

  return {
    scriptName: "checkout-worker",
    outcome: "exception",
    eventTimestampMs,
    exceptions: [
      {
        name: "TypeError",
        message,
        stack: `TypeError: Cannot read properties of undefined (reading 'total')\n    at calculateTotal (src/checkout.ts:2:16)\n    at handleFetch (https://checkout.example.test/index.${bundleHash}.js:42:12)`,
        timestampMs: eventTimestampMs,
      },
    ],
    logs: [],
  };
}

function buildGitHubCheckRunPayload(overrides?: { headSha?: string; prNumber?: number }) {
  return {
    action: "completed",
    check_run: {
      id: 9001,
      name: "typecheck",
      head_sha: overrides?.headSha ?? "abcdef1234567890abcdef1234567890abcdef12",
      status: "completed",
      conclusion: "failure",
      completed_at: "2026-06-01T12:00:00Z",
      output: {
        title: "TS2322: Type 'undefined' is not assignable to type 'number'",
        summary: "Typecheck failed in src/checkout.ts",
        text: "src/checkout.ts(2,10): error TS18048: 'order' is possibly 'undefined'.",
      },
      pull_requests: [{ number: overrides?.prNumber ?? 42 }],
    },
    repository: {
      id: 101,
      name: "checkout",
      full_name: "acme/checkout",
      owner: { login: "acme" },
      default_branch: "main",
    },
  };
}

describe("Juryrigg end-to-end pipeline", () => {
  let testDb: InMemoryTestDb;
  let kv: InMemoryDedupKv;
  let artifacts: ReturnType<typeof createInMemoryArtifactsReader>;
  let fakeAi: ReturnType<typeof createFakeWorkersAi>;
  let fakeClef: ReturnType<typeof createInMemoryClefTriageFake>;
  let fakeEmail: ReturnType<typeof createInMemoryApprovalEmailPort>;
  let artifactsWorkspace: ReturnType<typeof createInMemoryArtifactsWorkspace>;
  let gitRuntime: ReturnType<typeof createInMemoryGitPatchRuntime>;
  let githubPr: ReturnType<typeof createInMemoryGitHubPrPort>;
  let workflowRuntime: ReturnType<typeof createInMemoryWorkflowRuntime>;
  let app: Hono<EvlogVariables>;

  beforeEach(async () => {
    initServerLogger();
    testDb = await createInMemoryTestDb();
    kv = createInMemoryDedupKv();

    artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts": INITIAL_CHECKOUT_SOURCE,
      },
      "acme/checkout@abcdef1234567890abcdef1234567890abcdef12": {
        "src/checkout.ts": INITIAL_CHECKOUT_SOURCE,
      },
    });
    fakeAi = createFakeWorkersAi([
      {
        isCodeBug: true,
        confidence: "high",
        reasoning: "order may be undefined before accessing order.total.",
        suspectedFiles: ["src/checkout.ts"],
      },
      {
        summary: "Guard against undefined order in calculateTotal.",
        unifiedDiff: VALID_UNIFIED_DIFF,
        affectedFiles: ["src/checkout.ts"],
      },
    ]);
    fakeClef = createInMemoryClefTriageFake({
      errorCategory: "code_bug",
      isPatchableInCode: 0.94,
      severityScore: 2.5,
    });
    fakeEmail = createInMemoryApprovalEmailPort();
    artifactsWorkspace = createInMemoryArtifactsWorkspace();
    gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/checkout.ts": INITIAL_CHECKOUT_SOURCE },
      commitSha: "feedface1234567890feedface1234567890abcd",
    });
    githubPr = createInMemoryGitHubPrPort({ nextPrNumber: 108 });

    workflowRuntime = createInMemoryWorkflowRuntime({
      getDeps: () => ({
        db: testDb.db,
        artifacts,
        ai: fakeAi.port,
        clefTriage: fakeClef,
        approvalEmail: fakeEmail,
        patching: {
          artifactsWorkspace,
          gitRuntime,
          githubPr,
        },
      }),
    });

    const rpcHandler = new RPCHandler(appRouter);

    app = new Hono<EvlogVariables>();
    app.use(evlog());
    app.use(
      "/*",
      cors({
        origin: TRUSTED_ORIGIN,
        allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowHeaders: ["Content-Type", "Authorization"],
        credentials: true,
      }),
    );
    app.use(
      "/*",
      createCsrfGuard({
        trustedOrigins: [TRUSTED_ORIGIN],
      }),
    );
    app.route(
      "/webhooks",
      createWebhookRoutes({
        getDb: () => testDb.db,
        getDedupKv: () => kv,
        getCloudflareSecret: () => TEST_CF_SECRET,
        getGitHubSecret: () => TEST_GH_SECRET,
        getIncidentWorkflow: () => workflowRuntime.binding,
      }),
    );
    app.route(
      "/approvals",
      createApprovalRoutes({
        getDedupKv: () => kv,
        getTokenSecret: () => TEST_APPROVAL_SECRET,
        getIncidentWorkflow: () => workflowRuntime.binding,
        now: () => FIXED_NOW,
      }),
    );
    app.use("/*", async (c, next) => {
      const rpcResult = await rpcHandler.handle(c.req.raw, {
        prefix: "/rpc",
        context: {
          session: null,
          db: testDb.db,
        },
      });
      if (rpcResult.matched) {
        return c.newResponse(rpcResult.response.body, rpcResult.response);
      }
      await next();
    });
  });

  afterEach(() => {
    testDb.close();
  });

  async function seedMapping() {
    return createServiceMapping(testDb.db, "test-user-owner", {
      serviceName: "checkout-worker",
      githubOwner: "acme",
      githubRepo: "checkout",
      defaultBranch: "main",
      enabled: true,
    });
  }

  describe("1. Webhook security & ingestion", () => {
    it("rejects unsigned or tampered Cloudflare and GitHub webhooks with 401 and accepts valid signed payloads", async () => {
      const mapping = await seedMapping();

      const cfBody = JSON.stringify(buildCloudflareExceptionPayload());
      const unsignedCf = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: cfBody,
      });
      expect(unsignedCf.status).toBe(401);

      const tamperedCf = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: `sha256=${"0".repeat(64)}`,
        },
        body: cfBody,
      });
      expect(tamperedCf.status).toBe(401);

      const ghBody = JSON.stringify(buildGitHubCheckRunPayload());
      const unsignedGh = await app.request("/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-event": "check_run",
        },
        body: ghBody,
      });
      expect(unsignedGh.status).toBe(401);

      const tamperedGh = await app.request("/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-event": "check_run",
          [GITHUB_SIGNATURE_HEADER]: `sha256=${"f".repeat(64)}`,
        },
        body: ghBody,
      });
      expect(tamperedGh.status).toBe(401);
      expect(workflowRuntime.createdIds).toHaveLength(0);

      // Valid signed Cloudflare Logpush webhook
      const validCfSig = await createSha256Signature(cfBody, TEST_CF_SECRET);
      const cfRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: validCfSig,
        },
        body: cfBody,
      });
      expect(cfRes.status).toBe(200);
      const cfJson = (await cfRes.json()) as {
        accepted: boolean;
        deduplicated: boolean;
        incidentId: string | null;
      };
      expect(cfJson.accepted).toBe(true);
      expect(cfJson.deduplicated).toBe(false);
      expect(cfJson.incidentId).toBeTruthy();
      await workflowRuntime.waitUntilPaused(cfJson.incidentId!);

      const cfIncident = await getIncidentById(testDb.db, mapping.userId, {
        id: cfJson.incidentId!,
      });
      expect(cfIncident.source).toBe("cloudflare_logpush");
      expect(cfIncident.serviceName).toBe("checkout-worker");
      expect(cfIncident.occurrenceCount).toBe(1);

      // Valid signed GitHub check_run webhook (prepare fresh AI responses for the second workflow)
      fakeAi = createFakeWorkersAi([
        {
          isCodeBug: true,
          confidence: "high",
          reasoning: "order may be undefined before accessing order.total.",
          suspectedFiles: ["src/checkout.ts"],
        },
        {
          summary: "Guard against undefined order in calculateTotal.",
          unifiedDiff: VALID_UNIFIED_DIFF,
          affectedFiles: ["src/checkout.ts"],
        },
      ]);

      const validGhSig = await createSha256Signature(ghBody, TEST_GH_SECRET);
      const ghRes = await app.request("/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-event": "check_run",
          "x-github-delivery": "delivery-e2e-1",
          [GITHUB_SIGNATURE_HEADER]: validGhSig,
        },
        body: ghBody,
      });
      expect(ghRes.status).toBe(200);
      const ghJson = (await ghRes.json()) as {
        accepted: boolean;
        deduplicated: boolean;
        incidentId: string | null;
      };
      expect(ghJson.accepted).toBe(true);
      expect(ghJson.deduplicated).toBe(false);
      expect(ghJson.incidentId).toBeTruthy();
      await workflowRuntime.waitUntilPaused(ghJson.incidentId!);

      const ghIncident = await getIncidentById(testDb.db, mapping.userId, {
        id: ghJson.incidentId!,
      });
      expect(ghIncident.source).toBe("github_webhook");
      expect(ghIncident.githubOwner).toBe("acme");
      expect(ghIncident.githubRepo).toBe("checkout");
      expect(ghIncident.prNumber).toBe(42);
      expect(workflowRuntime.createdIds).toEqual([cfJson.incidentId!, ghJson.incidentId!]);
    });
  });

  describe("2. Alert-storm deduplication", () => {
    it("deduplicates repeated signed alerts with volatile tokens, increments occurrenceCount, and triggers workflow only once", async () => {
      const mapping = await seedMapping();

      const firstBody = JSON.stringify(
        buildCloudflareExceptionPayload({
          requestToken: "req_11111111",
          bundleHash: "aaaa1111",
          eventTimestampMs: 1_760_000_000_000,
        }),
      );
      const firstRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: await createSha256Signature(
            firstBody,
            TEST_CF_SECRET,
          ),
        },
        body: firstBody,
      });
      expect(firstRes.status).toBe(200);
      const firstJson = (await firstRes.json()) as {
        accepted: boolean;
        deduplicated: boolean;
        incidentId: string;
      };
      expect(firstJson.accepted).toBe(true);
      expect(firstJson.deduplicated).toBe(false);
      await workflowRuntime.waitUntilPaused(firstJson.incidentId);

      // Second delivery: different volatile request token + bundle hash + timestamp -> KV dedup hit
      const secondBody = JSON.stringify(
        buildCloudflareExceptionPayload({
          requestToken: "req_99999999",
          bundleHash: "ffff9999",
          eventTimestampMs: 1_760_000_030_000,
        }),
      );
      const secondRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: await createSha256Signature(
            secondBody,
            TEST_CF_SECRET,
          ),
        },
        body: secondBody,
      });
      expect(secondRes.status).toBe(200);
      expect(await secondRes.json()).toEqual({
        accepted: true,
        deduplicated: true,
        incidentId: firstJson.incidentId,
      });

      // Third delivery after KV TTL expiration -> still deduplicated via active D1 incident
      kv.clear();
      const thirdBody = JSON.stringify(
        buildCloudflareExceptionPayload({
          requestToken: "req_55555555",
          bundleHash: "cccc5555",
          eventTimestampMs: 1_760_000_090_000,
        }),
      );
      const thirdRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: await createSha256Signature(
            thirdBody,
            TEST_CF_SECRET,
          ),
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
        id: firstJson.incidentId,
      });
      expect(persisted.occurrenceCount).toBe(3);
      expect(persisted.lastSeenAt.getTime()).toBe(1_760_000_090_000);
      expect(workflowRuntime.createdIds).toEqual([firstJson.incidentId]);
    });
  });

  describe("3. Clef 2 short-circuit path", () => {
    it.each(["setup_or_config", "transient_external"] as const)(
      "dismisses %s incidents with 0 Artifacts reads, 0 generative AI calls, and 0 approval emails",
      async (errorCategory) => {
        const mapping = await seedMapping();
        fakeClef = createInMemoryClefTriageFake({
          errorCategory,
          isPatchableInCode: 0.08,
          severityScore: 1.5,
        });
        fakeAi = createFakeWorkersAi([]);

        const body = JSON.stringify(
          buildCloudflareExceptionPayload({
            message:
              errorCategory === "setup_or_config"
                ? "Missing required secret STRIPE_API_KEY"
                : "Upstream 503 Service Unavailable from payments.example.test",
          }),
        );
        const res = await app.request("/webhooks/cloudflare", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: await createSha256Signature(body, TEST_CF_SECRET),
          },
          body,
        });
        expect(res.status).toBe(200);
        const { incidentId } = (await res.json()) as { incidentId: string };

        const result = await workflowRuntime.waitUntilComplete(incidentId);
        expect(result).toMatchObject({
          incidentId,
          isCodeBug: false,
          status: "dismissed",
          filesReadCount: 0,
          estimatedOps: 0,
          triage: {
            model: CLEF_MODEL_ID,
            errorCategory,
          },
        });

        expect(fakeClef.calls).toHaveLength(1);
        expect(artifacts.calls).toHaveLength(0);
        expect(fakeAi.calls).toHaveLength(0);
        expect(fakeEmail.sent).toHaveLength(0);
        expect(artifactsWorkspace.forks).toHaveLength(0);
        expect(artifactsWorkspace.tokenMints).toHaveLength(0);
        expect(gitRuntime.pushedCommits).toHaveLength(0);
        expect(githubPr.createdPrs).toHaveLength(0);

        const incident = await getIncidentById(testDb.db, mapping.userId, { id: incidentId });
        expect(incident.status).toBe("dismissed");

        const diagnoses = await listIncidentDiagnoses(testDb.db, incidentId);
        expect(diagnoses).toHaveLength(1);
        expect(diagnoses[0]?.model).toBe(CLEF_MODEL_ID);
        expect(diagnoses[0]?.isCodeBug).toBe(false);
        expect(diagnoses[0]?.filesReadCount).toBe(0);
        expect(diagnoses[0]?.reasoning).toContain(errorCategory);
      },
    );
  });

  describe("4. Full happy path (Approval -> Patch -> PR -> Teardown)", () => {
    it("ingests, triages, diagnoses, emails, defends against GET prefetch, enforces single-use POST, patches, opens PR, and tears down ephemeral repo", async () => {
      const mapping = await seedMapping();

      const body = JSON.stringify(buildCloudflareExceptionPayload());
      const ingestRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: await createSha256Signature(body, TEST_CF_SECRET),
        },
        body,
      });
      expect(ingestRes.status).toBe(200);
      const { incidentId } = (await ingestRes.json()) as {
        accepted: boolean;
        deduplicated: boolean;
        incidentId: string;
      };

      const record = await workflowRuntime.waitUntilPaused(incidentId);

      // Verify pre-approval state: Clef 2 -> Artifacts read (0.01 ops) -> Workers AI Pass 1 & 2 -> Email -> Paused
      expect(fakeClef.calls).toHaveLength(1);
      expect(artifacts.calls).toHaveLength(1);
      expect(fakeAi.calls).toHaveLength(2);
      expect(fakeEmail.sent).toHaveLength(1);
      expect(artifactsWorkspace.forks).toHaveLength(0);
      expect(artifactsWorkspace.tokenMints).toHaveLength(0);
      expect(gitRuntime.pushedCommits).toHaveLength(0);
      expect(githubPr.createdPrs).toHaveLength(0);

      const pausedIncident = await getIncidentById(testDb.db, mapping.userId, { id: incidentId });
      expect(pausedIncident.status).toBe("awaiting_approval");

      const diagnoses = await listIncidentDiagnoses(testDb.db, incidentId);
      expect(diagnoses).toHaveLength(1);
      expect(diagnoses[0]?.isCodeBug).toBe(true);
      expect(diagnoses[0]?.unifiedDiff).toBe(VALID_UNIFIED_DIFF);
      expect(diagnoses[0]?.filesReadCount).toBe(1);

      const email = fakeEmail.sent[0]!;
      const { approveToken, rejectToken } = extractApprovalTokens(email.text);
      expect(approveToken).not.toBe(rejectToken);

      const verifiedApprove = await verifyApprovalToken(
        approveToken,
        TEST_APPROVAL_SECRET,
        FIXED_NOW.getTime(),
      );
      const verifiedReject = await verifyApprovalToken(
        rejectToken,
        TEST_APPROVAL_SECRET,
        FIXED_NOW.getTime(),
      );
      expect(verifiedApprove.ok).toBe(true);
      expect(verifiedReject.ok).toBe(true);
      if (!verifiedApprove.ok || !verifiedReject.ok) {
        throw new Error("Expected valid approve and reject tokens");
      }
      expect(verifiedApprove.payload.action).toBe("approve");
      expect(verifiedReject.payload.action).toBe("reject");
      expect(verifiedApprove.payload.nonce).not.toBe(verifiedReject.payload.nonce);

      // Anti-prefetch check: GET /approvals/:approveToken renders confirmation HTML without mutating state
      const prefetchRes1 = await app.request(`/approvals/${encodeURIComponent(approveToken)}`, {
        method: "GET",
      });
      expect(prefetchRes1.status).toBe(200);
      expect(prefetchRes1.headers.get("content-type")).toContain("text/html");
      expect(prefetchRes1.headers.get("cache-control")).toContain("no-store");
      expect(prefetchRes1.headers.get("x-frame-options")).toBe("DENY");
      const confirmHtml = await prefetchRes1.text();
      expect(confirmHtml).toContain("Confirm Approve Fix");
      expect(confirmHtml).toContain('method="POST"');

      // Second GET (link scanner / prefetcher) still succeeds without side effects
      const prefetchRes2 = await app.request(`/approvals/${encodeURIComponent(approveToken)}`, {
        method: "GET",
      });
      expect(prefetchRes2.status).toBe(200);
      expect(record.receivedEvents).toHaveLength(0);
      expect(await kv.get(buildApprovalNonceKey(verifiedApprove.payload.nonce))).toBeNull();
      expect(artifactsWorkspace.tokenMints).toHaveLength(0);

      // Human submits POST /approvals/:approveToken -> consumes nonce & delivers human-approval event
      const approvePostRes = await app.request(`/approvals/${encodeURIComponent(approveToken)}`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ reason: "Verified minimal null guard" }).toString(),
      });
      expect(approvePostRes.status).toBe(200);
      expect(await approvePostRes.text()).toContain("Approved");
      expect(await kv.get(buildApprovalNonceKey(verifiedApprove.payload.nonce))).toBe("1");

      // Replaying POST /approvals/:approveToken must return 409 Conflict and not send a second event
      const replayPostRes = await app.request(`/approvals/${encodeURIComponent(approveToken)}`, {
        method: "POST",
        headers: { accept: "application/json" },
      });
      expect(replayPostRes.status).toBe(409);
      expect(await replayPostRes.json()).toMatchObject({
        code: "NONCE_ALREADY_USED",
      });
      expect(record.receivedEvents).toHaveLength(1);

      // Workflow completes: patch executed -> PR opened -> ephemeral Artifacts repo deleted
      const result = await workflowRuntime.waitUntilComplete(incidentId);
      expect(result).toMatchObject({
        incidentId,
        isCodeBug: true,
        status: "patched",
        filesReadCount: 1,
        estimatedOps: 0.01,
        decision: "approved",
        patch: {
          commitSha: "feedface1234567890feedface1234567890abcd",
          prNumber: 108,
          prUrl: "https://github.com/acme/checkout/pull/108",
          filesModified: ["src/checkout.ts"],
          teardownCompleted: true,
        },
      });
      expect(result.patch?.branchName).toMatch(/^juryrigg\/fix-/);
      expect(result.patch?.branchName).not.toBe("main");

      expect(record.executedSteps).toEqual([
        "load-incident",
        "clef-triage",
        "inspect-code",
        "diagnose-incident",
        "persist-diagnosis",
        "mark-awaiting-approval",
        SEND_APPROVAL_EMAIL_STEP_NAME,
        `waitForEvent:${HUMAN_APPROVAL_STEP_NAME}`,
        "record-approval-decision",
        EXECUTE_APPROVED_PATCH_STEP_NAME,
        RECORD_PATCH_RESULT_STEP_NAME,
      ]);

      // Artifacts free-tier & teardown invariants
      expect(artifactsWorkspace.forks).toHaveLength(1);
      expect(artifactsWorkspace.tokenMints).toHaveLength(1);
      expect(artifactsWorkspace.deletions).toHaveLength(1);
      expect(artifactsWorkspace.activeRepos.size).toBe(0);
      expect(gitRuntime.pushedCommits).toHaveLength(1);
      expect(gitRuntime.pushedCommits[0]?.branchName).toBe(result.patch?.branchName);
      expect(githubPr.createdPrs).toHaveLength(1);
      expect(githubPr.createdPrs[0]?.baseBranch).toBe("main");

      // Final persisted D1 state
      const patchedIncident = await getIncidentById(testDb.db, mapping.userId, { id: incidentId });
      expect(patchedIncident.status).toBe("patched");
      expect(patchedIncident.patchBranch).toBe(result.patch?.branchName);
      expect(patchedIncident.patchCommitSha).toBe("feedface1234567890feedface1234567890abcd");
      expect(patchedIncident.patchPrUrl).toBe("https://github.com/acme/checkout/pull/108");
    });
  });

  describe("5. Rejection safety path", () => {
    it("marks incident rejected on POST /approvals/:rejectToken with 0 write tokens, 0 pushes, and 0 PRs", async () => {
      const mapping = await seedMapping();

      const body = JSON.stringify(buildCloudflareExceptionPayload());
      const ingestRes = await app.request("/webhooks/cloudflare", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLOUDFLARE_HMAC_SIGNATURE_HEADER]: await createSha256Signature(body, TEST_CF_SECRET),
        },
        body,
      });
      expect(ingestRes.status).toBe(200);
      const { incidentId } = (await ingestRes.json()) as { incidentId: string };

      await workflowRuntime.waitUntilPaused(incidentId);
      expect(fakeEmail.sent).toHaveLength(1);
      const { rejectToken } = extractApprovalTokens(fakeEmail.sent[0]!.text);

      // GET confirmation page does not consume nonce or trigger rejection
      const getRes = await app.request(`/approvals/${encodeURIComponent(rejectToken)}`, {
        method: "GET",
      });
      expect(getRes.status).toBe(200);
      expect(await getRes.text()).toContain("Confirm Reject");

      // POST rejection delivers rejected event
      const postRes = await app.request(`/approvals/${encodeURIComponent(rejectToken)}`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ reason: "Will fix manually in upcoming refactor" }),
      });
      expect(postRes.status).toBe(200);
      expect(await postRes.json()).toMatchObject({
        ok: true,
        incidentId,
        decision: "rejected",
      });

      // Replay rejected with 409
      const replayRes = await app.request(`/approvals/${encodeURIComponent(rejectToken)}`, {
        method: "POST",
        headers: { accept: "application/json" },
      });
      expect(replayRes.status).toBe(409);

      const result = await workflowRuntime.waitUntilComplete(incidentId);
      expect(result.status).toBe("rejected");
      expect(result.decision).toBe("rejected");
      expect(result.patch).toBeUndefined();

      // Zero repo mutations
      expect(artifactsWorkspace.forks).toHaveLength(0);
      expect(artifactsWorkspace.tokenMints).toHaveLength(0);
      expect(artifactsWorkspace.deletions).toHaveLength(0);
      expect(gitRuntime.pushedCommits).toHaveLength(0);
      expect(githubPr.createdPrs).toHaveLength(0);

      const rejectedIncident = await getIncidentById(testDb.db, mapping.userId, { id: incidentId });
      expect(rejectedIncident.status).toBe("rejected");
      expect(rejectedIncident.patchBranch).toBeNull();
      expect(rejectedIncident.patchCommitSha).toBeNull();
      expect(rejectedIncident.patchPrUrl).toBeNull();
    });
  });

  describe("6. Security & secret-redaction checks", () => {
    it("enforces CSRF 403 on /rpc/* for missing or untrusted Origin while allowing trusted Origin", async () => {
      const missingOrigin = await app.request("/rpc/healthCheck", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(missingOrigin.status).toBe(403);
      expect(await missingOrigin.json()).toMatchObject({
        error: "Forbidden",
        message: "Missing Origin header",
      });

      const untrustedOrigin = await app.request("/rpc/healthCheck", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example.test",
        },
        body: JSON.stringify({}),
      });
      expect(untrustedOrigin.status).toBe(403);
      expect(await untrustedOrigin.json()).toMatchObject({
        error: "Forbidden",
        message: "Untrusted Origin header",
      });

      const trustedOrigin = await app.request("/rpc/healthCheck", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: TRUSTED_ORIGIN,
        },
        body: JSON.stringify({}),
      });
      expect(trustedOrigin.status).toBe(200);
      expect(await trustedOrigin.json()).toEqual({ json: "OK" });
    });

    it("redacts webhook secrets, GitHub/Artifacts tokens, cookies, and /approvals/<token> paths in evlog output", () => {
      initServerLogger();

      const fakeCookie = "better-auth.session_token=secret-session-cookie-value";
      const fakeGhToken = "ghp_1234567890abcdef1234567890abcdef1234";
      const fakeGhPat = "github_pat_1234567890abcdef1234567890abcdef";
      const fakeArtifactsToken = "art_ephemeral_write_token_abcdef123456";
      const fakeWebhookHmac =
        "sha256=abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
      const fakeApprovalToken =
        "eyJpbmNpZGVudElkIjoiaW5jLWUyZS0xIn0.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-sig";

      const webhookLogger = createRequestLogger({
        method: "POST",
        path: "/webhooks/github",
      });
      webhookLogger.set({
        headers: {
          cookie: fakeCookie,
          authorization: `Bearer ${fakeGhToken}`,
          "x-hub-signature-256": fakeWebhookHmac,
          "x-webhook-secret": TEST_CF_SECRET,
        },
        webhookSigningKey: TEST_GH_SECRET,
        githubToken: fakeGhToken,
        artifactsToken: fakeArtifactsToken,
        detail: `leaked ${fakeGhPat} and ${fakeWebhookHmac}`,
      });

      const webhookEvent = webhookLogger.emit();
      const serializedWebhook = JSON.stringify(webhookEvent);
      expect(EVLOG_REDACT_CONFIG.builtins).toContain("secrets");
      expect(EVLOG_REDACT_CONFIG.builtins).toContain("apiKeys");
      expect(serializedWebhook).not.toContain("secret-session-cookie-value");
      expect(serializedWebhook).not.toContain(fakeGhToken);
      expect(serializedWebhook).not.toContain(fakeGhPat);
      expect(serializedWebhook).not.toContain(fakeArtifactsToken);
      expect(serializedWebhook).not.toContain(TEST_CF_SECRET);
      expect(serializedWebhook).not.toContain(TEST_GH_SECRET);
      expect(serializedWebhook).not.toContain(
        "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
      );

      const approvalLogger = createRequestLogger({
        method: "POST",
        path: `/approvals/${fakeApprovalToken}`,
      });
      approvalLogger.set({
        eventType: HUMAN_APPROVAL_EVENT_TYPE,
        url: `${BASE_URL}/approvals/${fakeApprovalToken}`,
      });

      const approvalEvent = approvalLogger.emit();
      const serializedApproval = JSON.stringify(approvalEvent);
      expect(serializedApproval).not.toContain(fakeApprovalToken);
      expect(serializedApproval).not.toContain("eyJpbmNpZGVudElkIjoiaW5jLWUyZS0xIn0");
    });
  });
});
