import {
  buildApprovalNonceKey,
  createApprovalNonce,
  signApprovalToken,
  type ApprovalTokenPayload,
} from "@Juryrigg/api/modules/approvals/index";
import { createInMemoryDedupKv, type InMemoryDedupKv } from "@Juryrigg/api/testing";
import { evlog, type EvlogVariables } from "evlog/hono";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { createCsrfGuard } from "../../middleware/csrf";
import { initServerLogger } from "../../middleware/logging";
import { createApprovalRoutes, type IncidentWorkflowEventSender } from "./routes";

const TEST_TOKEN_SECRET = "test-approval-hmac-secret-value-0123456789";
const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const FIXED_NOW_SECONDS = Math.floor(FIXED_NOW.getTime() / 1000);

interface RecordedWorkflowEvent {
  workflowInstanceId: string;
  type: string;
  payload?: unknown;
}

describe("approval callback routes", () => {
  let kv: InMemoryDedupKv;
  let sentEvents: RecordedWorkflowEvent[];
  let tokenSecret: string | undefined;
  let workflowBinding: IncidentWorkflowEventSender | undefined;
  let app: Hono<EvlogVariables>;

  beforeEach(() => {
    initServerLogger();
    kv = createInMemoryDedupKv();
    sentEvents = [];
    tokenSecret = TEST_TOKEN_SECRET;
    workflowBinding = {
      async get(workflowInstanceId: string) {
        return {
          async sendEvent(options) {
            sentEvents.push({
              workflowInstanceId,
              type: options.type,
              payload: options.payload,
            });
          },
        };
      },
    };

    app = new Hono<EvlogVariables>();
    app.use(evlog());
    app.use(
      "/*",
      createCsrfGuard({
        trustedOrigins: ["http://localhost:3001"],
      }),
    );
    app.route(
      "/approvals",
      createApprovalRoutes({
        getDedupKv: () => kv,
        getTokenSecret: () => tokenSecret,
        getIncidentWorkflow: () => workflowBinding,
        now: () => FIXED_NOW,
      }),
    );
  });

  async function makeToken(overrides?: Partial<ApprovalTokenPayload>): Promise<{
    token: string;
    payload: ApprovalTokenPayload;
  }> {
    const payload: ApprovalTokenPayload = {
      incidentId: "inc-test-001",
      diagnosisId: "diag-test-001",
      workflowInstanceId: "wf-test-001",
      action: "approve",
      nonce: createApprovalNonce(),
      exp: FIXED_NOW_SECONDS + 3600,
      ...overrides,
    };
    const token = await signApprovalToken(payload, TEST_TOKEN_SECRET);
    return { token, payload };
  }

  describe("GET /approvals/:token", () => {
    it("renders confirmation HTML for approve and reject tokens without mutating state or consuming nonce", async () => {
      const { token, payload } = await makeToken({ action: "approve" });

      const firstRes = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "GET",
      });
      expect(firstRes.status).toBe(200);
      expect(firstRes.headers.get("content-type")).toContain("text/html");
      expect(firstRes.headers.get("cache-control")).toContain("no-store");
      expect(firstRes.headers.get("referrer-policy")).toBe("no-referrer");
      expect(firstRes.headers.get("x-frame-options")).toBe("DENY");

      const html = await firstRes.text();
      expect(html).toContain("Approve Fix");
      expect(html).toContain(payload.incidentId);
      expect(html).toContain(payload.diagnosisId);
      expect(html).toContain(`action="/approvals/${encodeURIComponent(token)}"`);
      expect(html).toContain('method="POST"');
      expect(html).toContain("background:#09090b");
      expect(html).toContain("background:#111113");
      expect(html).toContain("border:1px solid #27272a");
      expect(html).toContain("color:#fafafa");
      expect(html).toContain("background:#fafafa;color:#09090b");

      // Simulated email scanner / prefetcher hitting GET a second time still succeeds
      const secondRes = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "GET",
      });
      expect(secondRes.status).toBe(200);

      // Zero state mutations on GET
      expect(sentEvents).toHaveLength(0);
      expect(await kv.get(buildApprovalNonceKey(payload.nonce))).toBeNull();

      // Reject token renders Reject confirmation copy
      const reject = await makeToken({ action: "reject" });
      const rejectRes = await app.request(`/approvals/${encodeURIComponent(reject.token)}`, {
        method: "GET",
      });
      expect(rejectRes.status).toBe(200);
      expect(await rejectRes.text()).toContain("Confirm Reject");
      expect(sentEvents).toHaveLength(0);
    });

    it("escapes HTML special characters in token metadata", async () => {
      const { token } = await makeToken({
        incidentId: 'inc-<script>alert("xss")</script>',
      });

      const res = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "GET",
      });
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).not.toContain("<script>");
      expect(html).toContain("&lt;script&gt;");
    });

    it("returns 400 for malformed tokens, 401 for tampered tokens, and 410 for expired tokens", async () => {
      const malformedRes = await app.request("/approvals/not-a-valid-token", { method: "GET" });
      expect(malformedRes.status).toBe(400);

      const { token } = await makeToken();
      const [encodedPayload, encodedSig] = token.split(".");
      const tamperedSig = (encodedSig?.[0] === "A" ? "B" : "A") + (encodedSig?.slice(1) ?? "");
      const tamperedRes = await app.request(`/approvals/${encodedPayload}.${tamperedSig}`, {
        method: "GET",
      });
      expect(tamperedRes.status).toBe(401);

      const expired = await makeToken({ exp: FIXED_NOW_SECONDS - 10 });
      const expiredRes = await app.request(`/approvals/${encodeURIComponent(expired.token)}`, {
        method: "GET",
      });
      expect(expiredRes.status).toBe(410);
      expect(await expiredRes.text()).toContain("Expired");
      expect(sentEvents).toHaveLength(0);
    });

    it("returns 409 when GET checks a token whose nonce was already consumed", async () => {
      const { token, payload } = await makeToken();
      await kv.put(buildApprovalNonceKey(payload.nonce), "1", { expirationTtl: 3600 });

      const res = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "GET",
      });
      expect(res.status).toBe(409);
      expect(await res.text()).toContain("Already Used");
    });
  });

  describe("POST /approvals/:token", () => {
    it("verifies token, consumes nonce, sends human-approval approved event once, and rejects replays with 409", async () => {
      const { token, payload } = await makeToken({ action: "approve" });

      const formBody = new URLSearchParams({ reason: "Looks clean and minimal" }).toString();
      const firstRes = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
        },
        body: formBody,
      });

      expect(firstRes.status).toBe(200);
      expect(firstRes.headers.get("content-type")).toContain("text/html");
      const html = await firstRes.text();
      expect(html).toContain("Approved");
      expect(html).toContain(payload.incidentId);

      expect(sentEvents).toEqual([
        {
          workflowInstanceId: payload.workflowInstanceId,
          type: "human-approval",
          payload: {
            decision: "approved",
            actor: "email-approval",
            reason: "Looks clean and minimal",
          },
        },
      ]);
      expect(await kv.get(buildApprovalNonceKey(payload.nonce))).toBe("1");

      // Replay must be rejected with 409 Conflict and must NOT deliver a second event
      const replayRes = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "POST",
      });
      expect(replayRes.status).toBe(409);
      expect(sentEvents).toHaveLength(1);
    });

    it("delivers rejected decision and returns JSON when Accept: application/json is set", async () => {
      const { token, payload } = await makeToken({ action: "reject" });

      const res = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ reason: "Fixing manually in another branch" }),
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ok: true,
        incidentId: payload.incidentId,
        diagnosisId: payload.diagnosisId,
        workflowInstanceId: payload.workflowInstanceId,
        decision: "rejected",
      });

      expect(sentEvents).toEqual([
        {
          workflowInstanceId: payload.workflowInstanceId,
          type: "human-approval",
          payload: {
            decision: "rejected",
            actor: "email-approval",
            reason: "Fixing manually in another branch",
          },
        },
      ]);
    });

    it("omits empty reason from workflow event payload", async () => {
      const { token, payload } = await makeToken({ action: "approve" });

      const res = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "reason=   ",
      });

      expect(res.status).toBe(200);
      expect(sentEvents).toEqual([
        {
          workflowInstanceId: payload.workflowInstanceId,
          type: "human-approval",
          payload: {
            decision: "approved",
            actor: "email-approval",
          },
        },
      ]);
    });

    it("rejects tampered tokens (401), malformed tokens (400), and expired tokens (410) without mutating KV or workflow", async () => {
      const malformedRes = await app.request("/approvals/bad-token", {
        method: "POST",
        headers: { accept: "application/json" },
      });
      expect(malformedRes.status).toBe(400);

      const { token, payload } = await makeToken();
      const [encodedPayload, encodedSig] = token.split(".");
      const tamperedSig = (encodedSig?.[0] === "A" ? "B" : "A") + (encodedSig?.slice(1) ?? "");
      const tamperedRes = await app.request(`/approvals/${encodedPayload}.${tamperedSig}`, {
        method: "POST",
        headers: { accept: "application/json" },
      });
      expect(tamperedRes.status).toBe(401);

      const expired = await makeToken({ exp: FIXED_NOW_SECONDS - 1 });
      const expiredRes = await app.request(`/approvals/${encodeURIComponent(expired.token)}`, {
        method: "POST",
        headers: { accept: "application/json" },
      });
      expect(expiredRes.status).toBe(410);

      expect(sentEvents).toHaveLength(0);
      expect(await kv.get(buildApprovalNonceKey(payload.nonce))).toBeNull();
      expect(await kv.get(buildApprovalNonceKey(expired.payload.nonce))).toBeNull();
    });

    it("returns 503 when token secret or workflow binding is unconfigured without consuming nonce", async () => {
      const { token, payload } = await makeToken();

      tokenSecret = "";
      const noSecretRes = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { accept: "application/json" },
      });
      expect(noSecretRes.status).toBe(503);

      tokenSecret = TEST_TOKEN_SECRET;
      workflowBinding = undefined;
      const noWorkflowRes = await app.request(`/approvals/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { accept: "application/json" },
      });
      expect(noWorkflowRes.status).toBe(503);
      expect(await kv.get(buildApprovalNonceKey(payload.nonce))).toBeNull();
      expect(sentEvents).toHaveLength(0);
    });
  });
});
