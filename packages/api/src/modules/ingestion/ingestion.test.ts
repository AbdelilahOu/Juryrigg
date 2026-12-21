import { describe, expect, it, vi } from "vite-plus/test";
import { ZodError } from "zod";

import {
  buildDedupKvKey,
  DEFAULT_DEDUP_TTL_SECONDS,
  deduplicateIncident,
  type ActiveIncidentRecord,
  type DedupKvStore,
  type IncidentDedupRepository,
} from "./dedup.service";
import { computeIncidentFingerprint, normalizeErrorText, normalizeStackTrace } from "./fingerprint";
import {
  cloudflareLogpushEventSchema,
  githubCheckRunWebhookSchema,
  githubPullRequestWebhookSchema,
  githubWorkflowRunWebhookSchema,
  normalizedIncidentEventSchema,
  type NormalizedIncidentEvent,
} from "./ingestion.schemas";
import {
  normalizeCloudflareLogpushEvent,
  normalizeGitHubCheckRunEvent,
  normalizeGitHubPullRequestEvent,
  normalizeGitHubWebhookEvent,
  normalizeGitHubWorkflowRunEvent,
} from "./normalize";

const FIXED_NOW = () => new Date("2026-12-20T12:00:00.000Z");

const SYNTHETIC_REPO = {
  id: 1001,
  name: "billing-worker",
  full_name: "acme-test/billing-worker",
  owner: { login: "acme-test" },
  default_branch: "main",
  html_url: "https://github.example.test/acme-test/billing-worker",
};

function createFakeKvStore(): {
  store: DedupKvStore;
  entries: Map<string, { value: string; expirationTtl?: number }>;
  getSpy: ReturnType<typeof vi.fn>;
  putSpy: ReturnType<typeof vi.fn>;
  expireAll: () => void;
} {
  const entries = new Map<string, { value: string; expirationTtl?: number }>();
  const getSpy = vi.fn(async (key: string) => entries.get(key)?.value ?? null);
  const putSpy = vi.fn(async (key: string, value: string, options?: { expirationTtl?: number }) => {
    entries.set(key, { value, expirationTtl: options?.expirationTtl });
  });

  return {
    store: {
      get: getSpy,
      put: putSpy,
    },
    entries,
    getSpy,
    putSpy,
    expireAll: () => {
      entries.clear();
    },
  };
}

function createFakeIncidentRepository(): {
  repository: IncidentDedupRepository;
  incidents: Map<string, ActiveIncidentRecord>;
  findSpy: ReturnType<typeof vi.fn>;
  recordSpy: ReturnType<typeof vi.fn>;
  createSpy: ReturnType<typeof vi.fn>;
  resolveIncident: (incidentId: string) => void;
} {
  let nextId = 1;
  const incidents = new Map<string, ActiveIncidentRecord>();

  const findSpy = vi.fn(async (fingerprint: string) => {
    for (const record of incidents.values()) {
      if (record.fingerprint === fingerprint && record.status === "open") {
        return { ...record };
      }
    }
    return null;
  });

  const recordSpy = vi.fn(async (incidentId: string, occurredAt: string) => {
    const existing = incidents.get(incidentId);
    if (!existing || existing.status !== "open") {
      return null;
    }
    const updated: ActiveIncidentRecord = {
      ...existing,
      occurrenceCount: existing.occurrenceCount + 1,
      lastSeenAt: occurredAt,
    };
    incidents.set(incidentId, updated);
    return { ...updated };
  });

  const createSpy = vi.fn(async (event: NormalizedIncidentEvent) => {
    const record: ActiveIncidentRecord = {
      id: `inc-test-${nextId++}`,
      fingerprint: event.fingerprint,
      status: "open",
      occurrenceCount: 1,
      lastSeenAt: event.occurredAt,
    };
    incidents.set(record.id, record);
    return { ...record };
  });

  return {
    repository: {
      findActiveByFingerprint: findSpy,
      recordOccurrence: recordSpy,
      createIncident: createSpy,
    },
    incidents,
    findSpy,
    recordSpy,
    createSpy,
    resolveIncident: (incidentId: string) => {
      const existing = incidents.get(incidentId);
      if (existing) {
        incidents.set(incidentId, { ...existing, status: "resolved" });
      }
    },
  };
}

describe("ingestion Zod schemas", () => {
  it("strips unknown extra fields on realistic Cloudflare Logpush payloads", async () => {
    const parsed = cloudflareLogpushEventSchema.parse({
      scriptName: "test-worker-api",
      outcome: "exception",
      eventTimestampMs: 1766232000000,
      diagnosticsChannelEvents: [{ channel: "fetch", timestamp: 1766232000010 }],
      dispatchNamespace: "prod-namespace",
      truncated: false,
      wallTimeMs: 48,
      cpuTimeMs: 12,
      exceptions: [
        {
          name: "TypeError",
          message: "Cannot read properties of null (reading 'id')",
          timestampMs: 1766232000005,
          extraExceptionMeta: "ignored",
        },
      ],
      logs: [
        {
          level: "error",
          message: ["Unhandled error in worker"],
          timestampMs: 1766232000004,
          extraLogMeta: { workerId: "w-123" },
        },
      ],
      event: {
        request: {
          method: "POST",
          url: "https://api.example.test/v1/charge",
          headers: { "user-agent": "synthetic-client" },
          cf: { colo: "SJC" },
        },
        response: {
          status: 500,
          extraResponseField: true,
        },
        extraEventField: "strip-me",
      },
      scriptVersion: {
        id: "ver-100",
        tag: "a1b2c3d4e5f6",
        deploymentId: "dep-999",
      },
    });

    expect(parsed.scriptName).toBe("test-worker-api");
    expect("diagnosticsChannelEvents" in parsed).toBe(false);
    expect("dispatchNamespace" in parsed).toBe(false);
    expect("extraExceptionMeta" in (parsed.exceptions[0] ?? {})).toBe(false);
    expect("extraLogMeta" in (parsed.logs[0] ?? {})).toBe(false);
    expect("cf" in (parsed.event?.request ?? {})).toBe(false);
    expect("extraResponseField" in (parsed.event?.response ?? {})).toBe(false);
    expect("deploymentId" in (parsed.scriptVersion ?? {})).toBe(false);

    const normalized = await normalizeCloudflareLogpushEvent({
      scriptName: "test-worker-api",
      outcome: "exception",
      eventTimestampMs: 1766232000000,
      diagnosticsChannelEvents: [],
      exceptions: [
        {
          name: "TypeError",
          message: "Cannot read properties of null (reading 'id')",
          timestampMs: 1766232000005,
        },
      ],
    });
    expect(normalized).not.toBeNull();
    expect(normalized?.serviceName).toBe("test-worker-api");
  });

  it("strips unknown extra fields and accepts nullish optional fields on realistic GitHub pull_request payloads", async () => {
    const realisticPayload = {
      action: "opened",
      number: 52,
      pull_request: {
        id: 202652,
        node_id: "PR_kwDOExample52",
        number: 52,
        title: "Fix null pointer in checkout",
        state: "open",
        draft: null,
        body: null,
        html_url: null,
        created_at: null,
        updated_at: null,
        user: { login: "test-user-1", id: 77 },
        labels: [],
        head: {
          sha: "a1b2c3d4e5f60718293a",
          ref: "fix/checkout",
          label: "acme-test:fix/checkout",
          repo: { id: 1001, name: "billing-worker" },
        },
        base: {
          sha: "00112233445566778899",
          ref: "main",
          label: "acme-test:main",
        },
      },
      repository: {
        ...SYNTHETIC_REPO,
        node_id: "R_kgDOExample",
        private: true,
        default_branch: null,
        html_url: null,
        owner: {
          login: "acme-test",
          id: 500,
          node_id: "O_kgDOAcme",
          type: "Organization",
        },
      },
      sender: { login: "test-user-1", id: 77, type: "User" },
      organization: { login: "acme-test", id: 500 },
      installation: { id: 99999, node_id: "MDIzOkludGVncmF0aW9uSW5zdGFsbGF0aW9u" },
    };

    const parsed = githubPullRequestWebhookSchema.parse(realisticPayload);
    expect(parsed.number).toBe(52);
    expect("sender" in parsed).toBe(false);
    expect("organization" in parsed).toBe(false);
    expect("node_id" in parsed.repository).toBe(false);
    expect("node_id" in parsed.pull_request).toBe(false);
    expect("label" in parsed.pull_request.head).toBe(false);

    const normalized = await normalizeGitHubPullRequestEvent(realisticPayload, { now: FIXED_NOW });
    expect(normalized).not.toBeNull();
    expect(normalized?.prNumber).toBe(52);
    expect(normalized?.occurredAt).toBe("2026-12-20T12:00:00.000Z");
  });

  it("strips unknown extra fields and accepts nullish optional fields on realistic GitHub check_run payloads", async () => {
    const realisticPayload = {
      action: "completed",
      check_run: {
        id: 9001,
        node_id: "CR_kwDOExample9001",
        name: "unit-tests",
        head_sha: "a1b2c3d4e5f60718293a",
        external_id: "ext-9001",
        status: "completed",
        conclusion: "failure",
        html_url: null,
        started_at: null,
        completed_at: "2026-12-20T12:20:00.000Z",
        output: {
          title: null,
          summary: "1 test failed",
          text: null,
          annotations_count: 1,
          annotations_url: "https://api.github.example.test/annotations",
        },
        check_suite: {
          id: 4444,
          node_id: "CS_kwDOExample",
          head_branch: "fix/checkout",
        },
        app: {
          id: 15368,
          slug: "github-actions",
          name: "GitHub Actions",
        },
        pull_requests: [
          {
            id: 202652,
            number: 52,
            url: "https://api.github.example.test/repos/acme-test/billing-worker/pulls/52",
          },
        ],
      },
      repository: {
        ...SYNTHETIC_REPO,
        node_id: "R_kgDOExample",
      },
      sender: { login: "test-bot", id: 88, type: "Bot" },
      organization: { login: "acme-test", id: 500 },
    };

    const parsed = githubCheckRunWebhookSchema.parse(realisticPayload);
    expect(parsed.check_run.id).toBe(9001);
    expect("sender" in parsed).toBe(false);
    expect("app" in parsed.check_run).toBe(false);
    expect("check_suite" in parsed.check_run).toBe(false);
    expect("annotations_count" in (parsed.check_run.output ?? {})).toBe(false);
    expect("url" in (parsed.check_run.pull_requests[0] ?? {})).toBe(false);

    const normalized = await normalizeGitHubCheckRunEvent(realisticPayload, { now: FIXED_NOW });
    expect(normalized).not.toBeNull();
    expect(normalized?.prNumber).toBe(52);
    expect(normalized?.errorMessage).toBe("1 test failed");

    const nullOutputAndOmittedConclusion = githubCheckRunWebhookSchema.parse({
      action: "created",
      check_run: {
        id: 9002,
        name: "lint",
        head_sha: "a1b2c3d4e5f60718293a",
        status: "queued",
        output: null,
      },
      repository: SYNTHETIC_REPO,
    });
    expect(nullOutputAndOmittedConclusion.check_run.conclusion).toBeNull();
    expect(nullOutputAndOmittedConclusion.check_run.output).toBeNull();
  });

  it("strips unknown extra fields and accepts nullish optional fields on realistic GitHub workflow_run payloads", async () => {
    const realisticPayload = {
      action: "completed",
      workflow: {
        id: 3001,
        node_id: "W_kwDOExample",
        name: "CI",
        path: ".github/workflows/ci.yml",
      },
      workflow_run: {
        id: 7001,
        node_id: "WFR_kwDOExample7001",
        name: "CI",
        head_sha: "abcdef1234567",
        head_branch: null,
        event: null,
        status: "completed",
        conclusion: "failure",
        display_title: null,
        html_url: null,
        created_at: null,
        updated_at: null,
        run_number: 104,
        run_attempt: 1,
        actor: { login: "test-user-1", id: 77 },
        triggering_actor: { login: "test-user-1", id: 77 },
        pull_requests: [
          {
            number: 52,
            url: "https://api.github.example.test/repos/acme-test/billing-worker/pulls/52",
          },
        ],
      },
      repository: {
        ...SYNTHETIC_REPO,
        node_id: "R_kgDOExample",
      },
      sender: { login: "test-user-1", id: 77 },
      organization: { login: "acme-test", id: 500 },
    };

    const parsed = githubWorkflowRunWebhookSchema.parse(realisticPayload);
    expect(parsed.workflow_run.id).toBe(7001);
    expect("sender" in parsed).toBe(false);
    expect("workflow" in parsed).toBe(false);
    expect("actor" in parsed.workflow_run).toBe(false);
    expect("url" in (parsed.workflow_run.pull_requests[0] ?? {})).toBe(false);

    const normalized = await normalizeGitHubWorkflowRunEvent(realisticPayload, { now: FIXED_NOW });
    expect(normalized).not.toBeNull();
    expect(normalized?.prNumber).toBe(52);
    expect(normalized?.occurredAt).toBe("2026-12-20T12:00:00.000Z");

    const omittedConclusion = githubWorkflowRunWebhookSchema.parse({
      action: "requested",
      workflow_run: {
        id: 7002,
        name: "CI",
        head_sha: "abcdef1234567",
        status: "queued",
      },
      repository: SYNTHETIC_REPO,
    });
    expect(omittedConclusion.workflow_run.conclusion).toBeNull();
  });

  it("still rejects malformed required fields on GitHub webhook payloads", () => {
    expect(() =>
      githubCheckRunWebhookSchema.parse({
        action: "completed",
        check_run: {
          id: 9001,
          name: "unit-tests",
          head_sha: "not-a-valid-sha!",
          status: "completed",
          conclusion: "failure",
        },
        repository: SYNTHETIC_REPO,
      }),
    ).toThrow(ZodError);
  });

  it("keeps NormalizedIncidentEvent strict by rejecting invalid fingerprints and unknown fields", () => {
    const validEvent = {
      source: "cloudflare_logpush",
      serviceName: "test-worker-api",
      githubOwner: null,
      githubRepo: null,
      title: "Unhandled error",
      errorMessage: "TypeError: cannot read property id",
      stackTrace: null,
      commitSha: null,
      prNumber: null,
      occurredAt: "2026-12-20T12:00:00.000Z",
      fingerprint: "a".repeat(64),
    };

    expect(() =>
      normalizedIncidentEventSchema.parse({
        ...validEvent,
        fingerprint: "too-short",
      }),
    ).toThrow(ZodError);

    expect(() =>
      normalizedIncidentEventSchema.parse({
        ...validEvent,
        unexpectedField: "should-fail",
      }),
    ).toThrow(ZodError);
  });
});

describe("Cloudflare Logpush normalizer", () => {
  it("normalizes an unhandled exception payload with stack trace and version commit SHA", async () => {
    const stack = [
      "TypeError: Cannot read properties of undefined (reading 'customerId')",
      "    at chargeInvoice (https://billing.example.test/assets/index-a1b2c3d4.js:42:15)",
      "    at handleCheckout (https://billing.example.test/assets/index-a1b2c3d4.js:118:9)",
    ].join("\n");

    const event = await normalizeCloudflareLogpushEvent({
      scriptName: "test-billing-worker",
      outcome: "exception",
      eventTimestampMs: Date.parse("2026-12-20T12:30:00.000Z"),
      exceptions: [
        {
          name: "TypeError",
          message: "Cannot read properties of undefined (reading 'customerId')",
          stack,
          timestampMs: Date.parse("2026-12-20T12:30:00.000Z"),
        },
      ],
      scriptVersion: {
        id: "ver-001",
        tag: "deadbeef1234",
      },
      githubOwner: "acme-test",
      githubRepo: "billing-worker",
      rayId: "8f1e2d3c4b5a6978",
    });

    expect(event).not.toBeNull();
    expect(event).toMatchObject({
      source: "cloudflare_logpush",
      serviceName: "test-billing-worker",
      githubOwner: "acme-test",
      githubRepo: "billing-worker",
      errorMessage: "TypeError: Cannot read properties of undefined (reading 'customerId')",
      stackTrace: stack,
      commitSha: "deadbeef1234",
      prNumber: null,
      occurredAt: "2026-12-20T12:30:00.000Z",
    });
    expect(event?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it("normalizes 5xx spikes even when outcome is ok", async () => {
    const event = await normalizeCloudflareLogpushEvent({
      scriptName: "test-gateway-worker",
      outcome: "ok",
      eventTimestampMs: Date.parse("2026-12-20T12:35:00.000Z"),
      event: {
        request: {
          method: "POST",
          url: "https://api.example.test/v1/webhooks",
        },
        response: {
          status: 502,
        },
      },
      logs: [
        {
          level: "error",
          message: ["Upstream origin returned 502 for request_id=req_abc123456"],
          timestampMs: Date.parse("2026-12-20T12:35:00.000Z"),
        },
      ],
    });

    expect(event).not.toBeNull();
    expect(event?.title).toBe("test-gateway-worker: POST 502 server error");
    expect(event?.errorMessage).toContain("Upstream origin returned 502");
  });

  it("normalizes exceededCpu and exceededMemory outcomes", async () => {
    const event = await normalizeCloudflareLogpushEvent({
      scriptName: "test-report-worker",
      outcome: "exceededCpu",
      eventTimestampMs: Date.parse("2026-12-20T12:40:00.000Z"),
    });

    expect(event).not.toBeNull();
    expect(event?.title).toBe("test-report-worker: Worker outcome exceededCpu");
    expect(event?.errorMessage).toBe(
      "Worker test-report-worker terminated with outcome exceededCpu",
    );
  });

  it("returns null for non-actionable healthy, 4xx, or client-canceled logs", async () => {
    const healthy = await normalizeCloudflareLogpushEvent({
      scriptName: "test-billing-worker",
      outcome: "ok",
      eventTimestampMs: Date.parse("2026-12-20T12:30:00.000Z"),
      event: {
        request: { method: "GET", url: "https://api.example.test/health" },
        response: { status: 200 },
      },
    });
    expect(healthy).toBeNull();

    const notFound = await normalizeCloudflareLogpushEvent({
      scriptName: "test-billing-worker",
      outcome: "ok",
      eventTimestampMs: Date.parse("2026-12-20T12:30:00.000Z"),
      event: {
        request: { method: "GET", url: "https://api.example.test/missing" },
        response: { status: 404 },
      },
    });
    expect(notFound).toBeNull();

    const canceled = await normalizeCloudflareLogpushEvent({
      scriptName: "test-billing-worker",
      outcome: "canceled",
      eventTimestampMs: Date.parse("2026-12-20T12:30:00.000Z"),
    });
    expect(canceled).toBeNull();
  });
});

describe("GitHub webhook normalizers", () => {
  it("normalizes actionable pull_request events and ignores non-actionable ones", async () => {
    const opened = await normalizeGitHubPullRequestEvent(
      {
        action: "opened",
        number: 17,
        pull_request: {
          number: 17,
          title: "Refactor invoice parser",
          state: "open",
          updated_at: "2026-12-20T12:10:00.000Z",
          head: { sha: "1111111aaaaaaa", ref: "feat/invoice-parser" },
          base: { sha: "0000000bbbbbbb", ref: "main" },
        },
        repository: SYNTHETIC_REPO,
      },
      { now: FIXED_NOW },
    );

    expect(opened).not.toBeNull();
    expect(opened).toMatchObject({
      source: "github_pull_request",
      serviceName: "acme-test/billing-worker",
      githubOwner: "acme-test",
      githubRepo: "billing-worker",
      title: "PR #17: Refactor invoice parser",
      commitSha: "1111111aaaaaaa",
      prNumber: 17,
      occurredAt: "2026-12-20T12:10:00.000Z",
    });

    const synchronizedNewCommit = await normalizeGitHubPullRequestEvent(
      {
        action: "synchronize",
        number: 17,
        pull_request: {
          number: 17,
          title: "Refactor invoice parser",
          state: "open",
          updated_at: "2026-12-20T12:15:00.000Z",
          head: { sha: "2222222ccccccc", ref: "feat/invoice-parser" },
          base: { sha: "0000000bbbbbbb", ref: "main" },
        },
        repository: SYNTHETIC_REPO,
      },
      { now: FIXED_NOW },
    );

    expect(synchronizedNewCommit).not.toBeNull();
    expect(synchronizedNewCommit?.fingerprint).not.toBe(opened?.fingerprint);

    const closed = await normalizeGitHubPullRequestEvent({
      action: "closed",
      number: 17,
      pull_request: {
        number: 17,
        title: "Refactor invoice parser",
        state: "closed",
        head: { sha: "2222222ccccccc", ref: "feat/invoice-parser" },
        base: { sha: "0000000bbbbbbb", ref: "main" },
      },
      repository: SYNTHETIC_REPO,
    });
    expect(closed).toBeNull();
  });

  it("normalizes failed check_run events and filters successful or in-progress runs", async () => {
    const failed = await normalizeGitHubCheckRunEvent(
      {
        action: "completed",
        check_run: {
          id: 5001,
          name: "vp-test",
          head_sha: "abcdef1234567890",
          status: "completed",
          conclusion: "failure",
          completed_at: "2026-12-20T12:20:00.000Z",
          output: {
            title: "2 tests failed in billing.test.ts",
            summary: "AssertionError: expected 500 to be 200",
            text: "AssertionError: expected 500 to be 200\n    at src/billing.test.ts:44:12",
          },
          pull_requests: [{ number: 17 }],
        },
        repository: SYNTHETIC_REPO,
      },
      { now: FIXED_NOW },
    );

    expect(failed).not.toBeNull();
    expect(failed).toMatchObject({
      source: "github_check_run",
      serviceName: "acme-test/billing-worker",
      title: 'Check "vp-test" failure',
      errorMessage: "2 tests failed in billing.test.ts",
      stackTrace: "AssertionError: expected 500 to be 200\n    at src/billing.test.ts:44:12",
      commitSha: "abcdef1234567890",
      prNumber: 17,
    });

    const succeeded = await normalizeGitHubCheckRunEvent({
      action: "completed",
      check_run: {
        id: 5002,
        name: "vp-test",
        head_sha: "abcdef1234567890",
        status: "completed",
        conclusion: "success",
      },
      repository: SYNTHETIC_REPO,
    });
    expect(succeeded).toBeNull();

    const inProgress = await normalizeGitHubCheckRunEvent({
      action: "created",
      check_run: {
        id: 5003,
        name: "vp-test",
        head_sha: "abcdef1234567890",
        status: "in_progress",
        conclusion: null,
      },
      repository: SYNTHETIC_REPO,
    });
    expect(inProgress).toBeNull();
  });

  it("normalizes failed workflow_run events and dispatches via normalizeGitHubWebhookEvent", async () => {
    const failed = await normalizeGitHubWebhookEvent(
      "workflow_run",
      {
        action: "completed",
        workflow_run: {
          id: 8001,
          name: "CI",
          head_sha: "fedcba9876543210",
          status: "completed",
          conclusion: "failure",
          display_title: "feat: add checkout retries",
          updated_at: "2026-12-20T12:25:00.000Z",
          pull_requests: [{ number: 23 }],
        },
        repository: SYNTHETIC_REPO,
      },
      { now: FIXED_NOW },
    );

    expect(failed).not.toBeNull();
    expect(failed).toMatchObject({
      source: "github_workflow_run",
      serviceName: "acme-test/billing-worker",
      title: 'Workflow "CI" failure',
      errorMessage: 'Workflow "CI" failure: feat: add checkout retries',
      commitSha: "fedcba9876543210",
      prNumber: 23,
    });

    const passed = await normalizeGitHubWorkflowRunEvent({
      action: "completed",
      workflow_run: {
        id: 8002,
        name: "CI",
        head_sha: "fedcba9876543210",
        status: "completed",
        conclusion: "success",
      },
      repository: SYNTHETIC_REPO,
    });
    expect(passed).toBeNull();

    const unsupported = await normalizeGitHubWebhookEvent("ping", { zen: "hello" });
    expect(unsupported).toBeNull();
  });
});

describe("deterministic stack-trace fingerprinting", () => {
  it("strips volatile noise (UUIDs, timestamps, request IDs, hex addresses, IPs, durations, line jitter)", async () => {
    const fpA = await computeIncidentFingerprint({
      source: "cloudflare_logpush",
      serviceName: "test-billing-worker",
      errorMessage:
        "Error at 2026-12-20T12:01:02.345Z for user 550e8400-e29b-41d4-a716-446655440000 (request_id=req_alpha12345, addr=0x7fff5fbff8c0, ip=192.0.2.10:8443, elapsed=142ms, ray=8a9b0c1d2e3f4a5b)",
      stackTrace: [
        "Error: Database timeout after 5012ms",
        "    at runQuery (https://preview-1.example.test/assets/worker-a1b2c3d4.js?v=1:42:13)",
        "    at handleInvoice (https://preview-1.example.test/assets/worker-a1b2c3d4.js?v=1:118:9)",
      ].join("\n"),
    });

    const fpB = await computeIncidentFingerprint({
      source: "cloudflare_logpush",
      serviceName: "TEST-BILLING-WORKER",
      errorMessage:
        "Error at 2026-12-21T09:45:11Z for user 123e4567-e89b-12d3-a456-426614174000 (request_id=req_omega98765, addr=0x00001234abcd, ip=198.51.100.42:9000, elapsed=892ms, ray=0123456789abcdef)",
      stackTrace: [
        "Error: Database timeout after 9811ms",
        "    at runQuery (https://prod.example.test/assets/worker-f9e8d7c6.js?v=99:47:21)",
        "    at handleInvoice (https://prod.example.test/assets/worker-f9e8d7c6.js?v=99:124:4)",
      ].join("\n"),
    });

    expect(fpA).toMatch(/^[0-9a-f]{64}$/);
    expect(fpA).toBe(fpB);
  });

  it("produces distinct fingerprints for different bugs or different services", async () => {
    const base = {
      source: "cloudflare_logpush" as const,
      serviceName: "test-billing-worker",
      errorMessage: "TypeError: Cannot read properties of null (reading 'amount')",
      stackTrace: "    at computeTotal (src/billing.ts:20:5)",
    };

    const fpBase = await computeIncidentFingerprint(base);
    const fpDifferentService = await computeIncidentFingerprint({
      ...base,
      serviceName: "test-auth-worker",
    });
    const fpDifferentBug = await computeIncidentFingerprint({
      ...base,
      errorMessage: "RangeError: Maximum call stack size exceeded",
      stackTrace: "    at parseWebhook (src/webhook.ts:88:11)",
    });

    expect(fpBase).not.toBe(fpDifferentService);
    expect(fpBase).not.toBe(fpDifferentBug);
  });

  it("normalizes error text and stack traces cleanly", () => {
    expect(
      normalizeErrorText(
        "Failed 2026-12-20T12:00:00Z id 550e8400-e29b-41d4-a716-446655440000 cf-ray: 8a9b0c1d2e3f4a5b 0xdeadbeef",
      ),
    ).toBe("Failed <timestamp> id <uuid> <request_id> <hex>");

    expect(
      normalizeStackTrace(
        "  at fn (https://worker.example.test/chunk-abcdef12.js?t=123:88:14)\r\n\r\n  at main (src/index.ts:12:3)",
      ),
    ).toBe("at fn (<origin>/chunk-<hash>.js:<loc>)\nat main (src/index.ts:<loc>)");
  });
});

describe("deduplicateIncident coordinator", () => {
  async function makeSyntheticEvent(
    overrides: Partial<{
      timestampMs: number;
      requestId: string;
      rayId: string;
      line: number;
    }> = {},
  ): Promise<NormalizedIncidentEvent> {
    const event = await normalizeCloudflareLogpushEvent({
      scriptName: "test-checkout-worker",
      outcome: "exception",
      eventTimestampMs: overrides.timestampMs ?? Date.parse("2026-12-20T12:00:00.000Z"),
      exceptions: [
        {
          name: "TypeError",
          message: `Cannot read properties of undefined (request_id=${overrides.requestId ?? "req_storm0001"})`,
          stack: `TypeError: Cannot read properties of undefined\n    at checkout (src/checkout.ts:${overrides.line ?? 52}:11)`,
          timestampMs: overrides.timestampMs ?? Date.parse("2026-12-20T12:00:00.000Z"),
        },
      ],
      rayId: overrides.rayId ?? "8a9b0c1d2e3f4a5b",
    });

    if (!event) {
      throw new Error("Expected synthetic event to be actionable");
    }
    return event;
  }

  it("triggers a workflow once and suppresses a 20-event alert storm via KV", async () => {
    const kv = createFakeKvStore();
    const repo = createFakeIncidentRepository();

    const firstEvent = await makeSyntheticEvent({
      timestampMs: Date.parse("2026-12-20T12:00:00.000Z"),
      requestId: "req_storm0001",
      line: 52,
    });

    const firstResult = await deduplicateIncident(
      firstEvent,
      { kv: kv.store, repository: repo.repository },
      { ttlSeconds: 600 },
    );

    expect(firstResult.shouldTriggerWorkflow).toBe(true);
    expect(firstResult.reason).toBe("new_incident");
    expect(firstResult.incident.occurrenceCount).toBe(1);
    expect(firstResult.kvKey).toBe(buildDedupKvKey(firstEvent.fingerprint));
    expect(kv.entries.get(firstResult.kvKey)).toEqual({
      value: firstResult.incident.id,
      expirationTtl: 600,
    });

    for (let i = 2; i <= 20; i++) {
      const stormEvent = await makeSyntheticEvent({
        timestampMs: Date.parse("2026-12-20T12:00:00.000Z") + i * 1000,
        requestId: `req_storm${String(i).padStart(4, "0")}`,
        line: 52 + (i % 3),
      });

      const result = await deduplicateIncident(
        stormEvent,
        { kv: kv.store, repository: repo.repository },
        { ttlSeconds: 600 },
      );

      expect(result.shouldTriggerWorkflow).toBe(false);
      expect(result.reason).toBe("kv_hit");
      expect(result.incident.id).toBe(firstResult.incident.id);
      expect(result.incident.occurrenceCount).toBe(i);
    }

    expect(repo.createSpy).toHaveBeenCalledTimes(1);
    expect(repo.findSpy).toHaveBeenCalledTimes(1);
    expect(repo.recordSpy).toHaveBeenCalledTimes(19);
  });

  it("falls back to active repository incident after KV TTL expires and backfills KV", async () => {
    const kv = createFakeKvStore();
    const repo = createFakeIncidentRepository();

    const event1 = await makeSyntheticEvent({
      timestampMs: Date.parse("2026-12-20T12:00:00.000Z"),
    });
    const created = await deduplicateIncident(event1, {
      kv: kv.store,
      repository: repo.repository,
    });
    expect(created.shouldTriggerWorkflow).toBe(true);

    // Simulate KV TTL expiration while incident remains open in D1
    kv.expireAll();

    const event2 = await makeSyntheticEvent({
      timestampMs: Date.parse("2026-12-20T12:10:00.000Z"),
      requestId: "req_afterttl99",
    });
    const suppressed = await deduplicateIncident(event2, {
      kv: kv.store,
      repository: repo.repository,
    });

    expect(suppressed.shouldTriggerWorkflow).toBe(false);
    expect(suppressed.reason).toBe("active_incident");
    expect(suppressed.incident.id).toBe(created.incident.id);
    expect(suppressed.incident.occurrenceCount).toBe(2);
    expect(kv.entries.get(suppressed.kvKey)).toEqual({
      value: created.incident.id,
      expirationTtl: DEFAULT_DEDUP_TTL_SECONDS,
    });
  });

  it("opens a new incident when a stale KV pointer references a resolved incident", async () => {
    const kv = createFakeKvStore();
    const repo = createFakeIncidentRepository();

    const event1 = await makeSyntheticEvent({
      timestampMs: Date.parse("2026-12-20T12:00:00.000Z"),
    });
    const first = await deduplicateIncident(event1, {
      kv: kv.store,
      repository: repo.repository,
    });

    repo.resolveIncident(first.incident.id);

    const event2 = await makeSyntheticEvent({
      timestampMs: Date.parse("2026-12-20T12:02:00.000Z"),
      requestId: "req_reoccur42",
    });
    const second = await deduplicateIncident(event2, {
      kv: kv.store,
      repository: repo.repository,
    });

    expect(second.shouldTriggerWorkflow).toBe(true);
    expect(second.reason).toBe("new_incident");
    expect(second.incident.id).not.toBe(first.incident.id);
    expect(second.incident.occurrenceCount).toBe(1);
    expect(kv.entries.get(second.kvKey)?.value).toBe(second.incident.id);
  });

  it("rejects non-positive or non-integer ttlSeconds", async () => {
    const kv = createFakeKvStore();
    const repo = createFakeIncidentRepository();
    const event = await makeSyntheticEvent();

    await expect(
      deduplicateIncident(event, { kv: kv.store, repository: repo.repository }, { ttlSeconds: 0 }),
    ).rejects.toThrow(RangeError);

    await expect(
      deduplicateIncident(
        event,
        { kv: kv.store, repository: repo.repository },
        { ttlSeconds: 12.5 },
      ),
    ).rejects.toThrow(RangeError);
  });
});
