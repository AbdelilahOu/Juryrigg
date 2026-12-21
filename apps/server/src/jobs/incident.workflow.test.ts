import {
  createInMemoryApprovalEmailPort,
  verifyApprovalToken,
} from "@Juryrigg/api/modules/approvals/index";
import { createInMemoryArtifactsReader } from "@Juryrigg/api/modules/artifacts/index";
import { createFakeWorkersAi } from "@Juryrigg/api/modules/diagnosis/index";
import {
  getIncidentById,
  listIncidentDiagnoses,
} from "@Juryrigg/api/modules/incidents/incidents.service";
import {
  ingestCloudflareWebhook,
  ingestGitHubWebhook,
} from "@Juryrigg/api/modules/ingestion/index";
import {
  createInMemoryArtifactsWorkspace,
  createInMemoryGitHubPrPort,
  createInMemoryGitPatchRuntime,
} from "@Juryrigg/api/modules/patching/index";
import { createServiceMapping } from "@Juryrigg/api/modules/service-mappings/service-mappings.service";
import {
  createInMemoryDedupKv,
  createInMemoryTestDb,
  type InMemoryTestDb,
} from "@Juryrigg/api/testing";
import type { WorkflowStepEvent, WorkflowTimeoutDuration } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

vi.mock("cloudflare:workers", () => ({
  WorkflowEntrypoint: class WorkflowEntrypoint {},
}));

import { createWorkersAiAdapter, WorkersAiAdapterError } from "../adapters/ai";
import {
  ArtifactsAdapterError,
  createArtifactsReaderAdapter,
  type ArtifactsReadOnlyBinding,
} from "../adapters/artifacts";
import { CLEF_MODEL_ID, createInMemoryClefTriageFake } from "../adapters/clef";
import { initServerLogger } from "../http/middleware/logging";
import {
  createWorkflowPatchingDeps,
  EXECUTE_APPROVED_PATCH_STEP_NAME,
  HUMAN_APPROVAL_EVENT_TYPE,
  HUMAN_APPROVAL_STEP_NAME,
  HUMAN_APPROVAL_TIMEOUT,
  IncidentWorkflowError,
  RECORD_PATCH_RESULT_STEP_NAME,
  runIncidentWorkflowSteps,
  SEND_APPROVAL_EMAIL_STEP_NAME,
  type HumanApprovalEventPayload,
  type IncidentWorkflowRuntimeEnv,
  type IncidentWorkflowStep,
} from "./incident.workflow";

interface RecordedWaitCall {
  name: string;
  options: {
    type: string;
    timeout?: WorkflowTimeoutDuration | number;
  };
}

function createFakeWorkflowStep(options?: {
  onWaitForEvent?: (call: RecordedWaitCall) => Promise<HumanApprovalEventPayload>;
}) {
  const executedSteps: string[] = [];
  const waitCalls: RecordedWaitCall[] = [];

  const step: IncidentWorkflowStep = {
    async do<T extends Rpc.Serializable<T>>(name: string, callback: () => Promise<T>): Promise<T> {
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
      const call: RecordedWaitCall = { name, options: waitOptions };
      waitCalls.push(call);
      if (!options?.onWaitForEvent) {
        throw new Error(`Unexpected waitForEvent("${name}") call`);
      }
      const payload = await options.onWaitForEvent(call);
      return {
        payload: payload as unknown as T,
        timestamp: new Date("2026-06-01T12:05:00Z"),
        type: waitOptions.type,
      };
    },
  };

  return { step, executedSteps, waitCalls };
}

const VALID_UNIFIED_DIFF = [
  "--- a/src/checkout.ts",
  "+++ b/src/checkout.ts",
  "@@ -1,3 +1,3 @@",
  " export function calculateTotal(order?: { total: number }) {",
  "-  return order.total;",
  "+  return order?.total ?? 0;",
  " }",
].join("\n");

describe("IncidentWorkflow", () => {
  let testDb: InMemoryTestDb;

  beforeEach(async () => {
    initServerLogger();
    testDb = await createInMemoryTestDb();
  });

  afterEach(() => {
    testDb.close();
  });

  async function seedIncident() {
    const mapping = await createServiceMapping(testDb.db, "test-user-owner", {
      serviceName: "checkout-worker",
      githubOwner: "acme",
      githubRepo: "checkout",
      defaultBranch: "main",
      enabled: true,
    });

    const kv = createInMemoryDedupKv();
    const ingested = await ingestCloudflareWebhook(
      {
        scriptName: "checkout-worker",
        outcome: "exception",
        eventTimestampMs: 1_760_000_000_000,
        exceptions: [
          {
            name: "TypeError",
            message: "Cannot read properties of undefined (reading 'total')",
            stack:
              "TypeError: Cannot read properties of undefined (reading 'total')\n    at calculateTotal (src/checkout.ts:2:16)",
            timestampMs: 1_760_000_000_000,
          },
        ],
        logs: [],
      },
      { db: testDb.db, kv },
    );

    if (!ingested.incidentId) {
      throw new Error("Expected ingested incidentId");
    }

    return {
      userId: mapping.userId,
      incidentId: ingested.incidentId,
    };
  }

  it("dismisses transient non-code bugs without pausing on waitForEvent", async () => {
    const { userId, incidentId } = await seedIncident();
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts":
          "export function calculateTotal(order?: { total: number }) { return order?.total ?? 0; }",
      },
    });
    const fakeAi = createFakeWorkersAi([
      {
        isCodeBug: false,
        confidence: "high",
        reasoning: "Upstream gateway timeout; no defect in checkout source.",
        suspectedFiles: ["src/checkout.ts"],
      },
    ]);
    const fakeStep = createFakeWorkflowStep();

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      workflowInstanceId: "wf-transient-1",
    });

    expect(result).toEqual({
      incidentId,
      diagnosisId: expect.any(String),
      isCodeBug: false,
      status: "dismissed",
      filesReadCount: 1,
      estimatedOps: 0.01,
    });

    expect(fakeStep.executedSteps).toEqual([
      "load-incident",
      "inspect-code",
      "diagnose-incident",
      "persist-diagnosis",
      "mark-dismissed",
    ]);
    expect(fakeStep.waitCalls).toHaveLength(0);
    expect(fakeAi.calls).toHaveLength(1);
    expect(artifacts.calls).toHaveLength(1);

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("dismissed");
    expect(updatedIncident.workflowInstanceId).toBe("wf-transient-1");

    const diagnoses = await listIncidentDiagnoses(testDb.db, incidentId);
    expect(diagnoses).toHaveLength(1);
    expect(diagnoses[0]?.isCodeBug).toBe(false);
    expect(diagnoses[0]?.summary).toBeNull();
    expect(diagnoses[0]?.unifiedDiff).toBeNull();
    expect(diagnoses[0]?.filesReadCount).toBe(1);
  });

  it("persists diagnosis, pauses on waitForEvent while awaiting_approval, and marks approved", async () => {
    const { userId, incidentId } = await seedIncident();
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts":
          "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n",
      },
    });
    const fakeAi = createFakeWorkersAi([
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

    let statusAtPause: string | undefined;
    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        const pausedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
        statusAtPause = pausedIncident.status;
        return {
          decision: "approved",
          decidedBy: "test-user-owner",
        };
      },
    });

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      workflowInstanceId: "wf-approved-1",
    });

    expect(statusAtPause).toBe("awaiting_approval");
    expect(result).toEqual({
      incidentId,
      diagnosisId: expect.any(String),
      isCodeBug: true,
      status: "approved",
      filesReadCount: 1,
      estimatedOps: 0.01,
      decision: "approved",
    });

    expect(fakeStep.executedSteps).toEqual([
      "load-incident",
      "inspect-code",
      "diagnose-incident",
      "persist-diagnosis",
      "mark-awaiting-approval",
      "record-approval-decision",
    ]);
    expect(fakeStep.waitCalls).toEqual([
      {
        name: HUMAN_APPROVAL_STEP_NAME,
        options: {
          type: HUMAN_APPROVAL_EVENT_TYPE,
          timeout: HUMAN_APPROVAL_TIMEOUT,
        },
      },
    ]);
    expect(fakeAi.calls).toHaveLength(2);

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("approved");
    expect(updatedIncident.workflowInstanceId).toBe("wf-approved-1");

    const diagnoses = await listIncidentDiagnoses(testDb.db, incidentId);
    expect(diagnoses).toHaveLength(1);
    expect(diagnoses[0]?.isCodeBug).toBe(true);
    expect(diagnoses[0]?.summary).toBe("Guard against undefined order in calculateTotal.");
    expect(diagnoses[0]?.unifiedDiff).toBe(VALID_UNIFIED_DIFF);
    expect(JSON.parse(diagnoses[0]?.affectedFilesJson ?? "[]")).toEqual(["src/checkout.ts"]);
    expect(diagnoses[0]?.filesReadCount).toBe(1);
  });

  it("marks incident rejected when human approval event rejects the patch", async () => {
    const { userId, incidentId } = await seedIncident();
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts":
          "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n",
      },
    });
    const fakeAi = createFakeWorkersAi([
      {
        isCodeBug: true,
        confidence: "medium",
        reasoning: "order may be undefined before accessing order.total.",
        suspectedFiles: ["src/checkout.ts"],
      },
      {
        summary: "Guard against undefined order in calculateTotal.",
        unifiedDiff: VALID_UNIFIED_DIFF,
        affectedFiles: ["src/checkout.ts"],
      },
    ]);

    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        return {
          decision: "rejected",
          decidedBy: "test-user-owner",
          reason: "Handled in separate release",
        };
      },
    });

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      workflowInstanceId: "wf-rejected-1",
    });

    expect(result.status).toBe("rejected");
    expect(result.decision).toBe("rejected");

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("rejected");
  });

  it("throws IncidentWorkflowError when incident does not exist", async () => {
    const artifacts = createInMemoryArtifactsReader();
    const fakeAi = createFakeWorkersAi([]);
    const fakeStep = createFakeWorkflowStep();

    await expect(
      runIncidentWorkflowSteps({ incidentId: "non-existent-incident" }, fakeStep.step, {
        db: testDb.db,
        artifacts,
        ai: fakeAi.port,
        workflowInstanceId: "wf-missing-1",
      }),
    ).rejects.toThrowError(IncidentWorkflowError);
  });

  it.each(["setup_or_config", "transient_external", "not_actionable"] as const)(
    "short-circuits on Clef 2 %s before Artifacts readFile and generative Workers AI",
    async (errorCategory) => {
      const { userId, incidentId } = await seedIncident();
      const artifacts = createInMemoryArtifactsReader({
        "acme/checkout@main": {
          "src/checkout.ts":
            "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n",
        },
      });
      const fakeAi = createFakeWorkersAi([]);
      const fakeClef = createInMemoryClefTriageFake({
        errorCategory,
        isPatchableInCode: 0.12,
        severityScore: 1.8,
      });
      const fakeStep = createFakeWorkflowStep();

      const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
        db: testDb.db,
        artifacts,
        ai: fakeAi.port,
        clefTriage: fakeClef,
        workflowInstanceId: `wf-clef-${errorCategory}`,
      });

      expect(result).toMatchObject({
        incidentId,
        diagnosisId: expect.any(String),
        isCodeBug: false,
        status: "dismissed",
        filesReadCount: 0,
        estimatedOps: 0,
        triage: {
          model: CLEF_MODEL_ID,
          errorCategory,
          isPatchableInCode: 0.12,
        },
      });

      expect(fakeStep.executedSteps).toEqual([
        "load-incident",
        "clef-triage",
        "persist-diagnosis",
        "mark-dismissed",
      ]);
      expect(fakeClef.calls).toHaveLength(1);
      expect(artifacts.calls).toHaveLength(0);
      expect(fakeAi.calls).toHaveLength(0);
      expect(fakeStep.waitCalls).toHaveLength(0);

      const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
      expect(updatedIncident.status).toBe("dismissed");

      const diagnoses = await listIncidentDiagnoses(testDb.db, incidentId);
      expect(diagnoses).toHaveLength(1);
      expect(diagnoses[0]?.model).toBe(CLEF_MODEL_ID);
      expect(diagnoses[0]?.isCodeBug).toBe(false);
      expect(diagnoses[0]?.filesReadCount).toBe(0);
      expect(diagnoses[0]?.confidence).toBe("high");
      expect(diagnoses[0]?.summary).toBeNull();
      expect(diagnoses[0]?.unifiedDiff).toBeNull();
      expect(diagnoses[0]?.reasoning).toContain(errorCategory);
      expect(diagnoses[0]?.reasoning).toContain("High");
      expect(diagnoses[0]?.reasoning).toContain("is_patchable_in_code=0.12");
    },
  );

  it("short-circuits when Clef 2 classifies code_bug below patchableThreshold", async () => {
    const { userId, incidentId } = await seedIncident();
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts":
          "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n",
      },
    });
    const fakeAi = createFakeWorkersAi([]);
    const fakeClef = createInMemoryClefTriageFake({
      errorCategory: "code_bug",
      isPatchableInCode: 0.35,
      severityScore: 2.2,
    });
    const fakeStep = createFakeWorkflowStep();

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      clefTriage: fakeClef,
      patchableThreshold: 0.5,
      workflowInstanceId: "wf-clef-low-prob",
    });

    expect(result.status).toBe("dismissed");
    expect(result.isCodeBug).toBe(false);
    expect(result.filesReadCount).toBe(0);
    expect(result.estimatedOps).toBe(0);
    expect(artifacts.calls).toHaveLength(0);
    expect(fakeAi.calls).toHaveLength(0);
    expect(fakeStep.executedSteps).toEqual([
      "load-incident",
      "clef-triage",
      "persist-diagnosis",
      "mark-dismissed",
    ]);

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("dismissed");

    const diagnoses = await listIncidentDiagnoses(testDb.db, incidentId);
    expect(diagnoses).toHaveLength(1);
    expect(diagnoses[0]?.model).toBe(CLEF_MODEL_ID);
    expect(diagnoses[0]?.filesReadCount).toBe(0);
    expect(diagnoses[0]?.confidence).toBe("medium");
    expect(diagnoses[0]?.reasoning).toContain("code_bug");
    expect(diagnoses[0]?.reasoning).toContain("0.35");
  });

  it("proceeds to Artifacts and Workers AI Pass 1/Pass 2 when Clef 2 confirms a patchable code_bug", async () => {
    const { userId, incidentId } = await seedIncident();
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts":
          "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n",
      },
    });
    const fakeAi = createFakeWorkersAi([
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
    const fakeClef = createInMemoryClefTriageFake({
      errorCategory: "code_bug",
      isPatchableInCode: 0.91,
      severityScore: 2.6,
    });
    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        return {
          decision: "approved",
          decidedBy: "test-user-owner",
        };
      },
    });

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      clefTriage: fakeClef,
      workflowInstanceId: "wf-clef-proceed",
    });

    expect(result).toMatchObject({
      incidentId,
      isCodeBug: true,
      status: "approved",
      filesReadCount: 1,
      estimatedOps: 0.01,
      decision: "approved",
      triage: {
        model: CLEF_MODEL_ID,
        errorCategory: "code_bug",
        isPatchableInCode: 0.91,
        severityLevel: "Critical",
      },
    });
    expect(fakeStep.executedSteps).toEqual([
      "load-incident",
      "clef-triage",
      "inspect-code",
      "diagnose-incident",
      "persist-diagnosis",
      "mark-awaiting-approval",
      "record-approval-decision",
    ]);
    expect(fakeClef.calls).toHaveLength(1);
    expect(artifacts.calls).toHaveLength(1);
    expect(fakeAi.calls).toHaveLength(2);

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("approved");
  });

  it("dispatches an approval email with distinct signed approve and reject links right before waitForEvent", async () => {
    const { userId, incidentId } = await seedIncident();
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts":
          "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n",
      },
    });
    const fakeAi = createFakeWorkersAi([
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
    const fakeClef = createInMemoryClefTriageFake({
      errorCategory: "code_bug",
      isPatchableInCode: 0.92,
      severityScore: 2.3,
    });
    const fakeEmail = createInMemoryApprovalEmailPort();
    const tokenSecret = "test-workflow-approval-secret-0123456789";
    const fixedNow = new Date("2026-06-01T12:00:00Z");

    let emailCountAtPause = 0;
    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        emailCountAtPause = fakeEmail.sent.length;
        return {
          decision: "approved",
          actor: "email-approval",
          reason: "Confirmed from email link",
        };
      },
    });

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      clefTriage: fakeClef,
      approvalEmail: fakeEmail,
      approvalConfig: {
        from: "alerts@example.test",
        to: "oncall@example.test",
        baseUrl: "https://server.example.test/",
        tokenSecret,
        tokenTtlSeconds: 7200,
      },
      workflowInstanceId: "wf-email-dispatch-1",
      now: () => fixedNow,
    });

    expect(result.status).toBe("approved");
    expect(emailCountAtPause).toBe(1);
    expect(fakeStep.executedSteps).toEqual([
      "load-incident",
      "clef-triage",
      "inspect-code",
      "diagnose-incident",
      "persist-diagnosis",
      "mark-awaiting-approval",
      SEND_APPROVAL_EMAIL_STEP_NAME,
      "record-approval-decision",
    ]);

    expect(fakeEmail.sent).toHaveLength(1);
    const sentMessage = fakeEmail.sent[0]!;
    expect(sentMessage.from).toBe("alerts@example.test");
    expect(sentMessage.to).toBe("oncall@example.test");
    expect(sentMessage.subject).toContain("checkout-worker");
    expect(sentMessage.text).toContain("Approve Fix:");
    expect(sentMessage.text).toContain("Reject:");
    expect(sentMessage.html).toContain("Approve Fix");
    expect(sentMessage.html).toContain("Reject");

    const approveMatch = sentMessage.text.match(
      /Approve Fix:\s+(https:\/\/server\.example\.test\/approvals\/([^\s]+))/,
    );
    const rejectMatch = sentMessage.text.match(
      /Reject:\s+(https:\/\/server\.example\.test\/approvals\/([^\s]+))/,
    );
    expect(approveMatch?.[2]).toBeTruthy();
    expect(rejectMatch?.[2]).toBeTruthy();

    const approveToken = decodeURIComponent(approveMatch![2]!);
    const rejectToken = decodeURIComponent(rejectMatch![2]!);
    expect(approveToken).not.toBe(rejectToken);

    const verifiedApprove = await verifyApprovalToken(
      approveToken,
      tokenSecret,
      fixedNow.getTime(),
    );
    const verifiedReject = await verifyApprovalToken(rejectToken, tokenSecret, fixedNow.getTime());
    expect(verifiedApprove.ok).toBe(true);
    expect(verifiedReject.ok).toBe(true);

    if (verifiedApprove.ok && verifiedReject.ok) {
      expect(verifiedApprove.payload.action).toBe("approve");
      expect(verifiedReject.payload.action).toBe("reject");
      expect(verifiedApprove.payload.incidentId).toBe(incidentId);
      expect(verifiedReject.payload.incidentId).toBe(incidentId);
      expect(verifiedApprove.payload.diagnosisId).toBe(result.diagnosisId);
      expect(verifiedReject.payload.diagnosisId).toBe(result.diagnosisId);
      expect(verifiedApprove.payload.workflowInstanceId).toBe("wf-email-dispatch-1");
      expect(verifiedReject.payload.workflowInstanceId).toBe("wf-email-dispatch-1");
      expect(verifiedApprove.payload.nonce).not.toBe(verifiedReject.payload.nonce);
      expect(verifiedApprove.payload.exp).toBe(Math.floor(fixedNow.getTime() / 1000) + 7200);
    }

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("approved");
  });

  it("does not send an approval email when the incident is dismissed", async () => {
    const { incidentId } = await seedIncident();
    const artifacts = createInMemoryArtifactsReader();
    const fakeAi = createFakeWorkersAi([]);
    const fakeClef = createInMemoryClefTriageFake({
      errorCategory: "transient_external",
      isPatchableInCode: 0.05,
      severityScore: 1.0,
    });
    const fakeEmail = createInMemoryApprovalEmailPort();
    const fakeStep = createFakeWorkflowStep();

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      clefTriage: fakeClef,
      approvalEmail: fakeEmail,
      approvalConfig: {
        from: "alerts@example.test",
        to: "oncall@example.test",
        baseUrl: "https://server.example.test",
        tokenSecret: "test-workflow-approval-secret-0123456789",
      },
      workflowInstanceId: "wf-email-dismissed-1",
    });

    expect(result.status).toBe("dismissed");
    expect(fakeEmail.sent).toHaveLength(0);
    expect(fakeStep.executedSteps).not.toContain(SEND_APPROVAL_EMAIL_STEP_NAME);
  });

  it("fails closed and skips approval email when Pass 2 dry-run validation fails after retry", async () => {
    const { userId, incidentId } = await seedIncident();
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts":
          "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n",
      },
    });
    const brokenDiff = [
      "--- a/src/checkout.ts",
      "+++ b/src/checkout.ts",
      "@@ -1,3 +1,3 @@",
      " export function calculateTotal(order?: { total: number }) {",
      "-  return order.nonExistentField;",
      "+  return order?.total ?? 0;",
      " }",
    ].join("\n");
    const fakeAi = createFakeWorkersAi([
      {
        isCodeBug: true,
        confidence: "high",
        reasoning: "order may be undefined before accessing order.total.",
        suspectedFiles: ["src/checkout.ts"],
      },
      {
        summary: "Broken diff attempt 1.",
        unifiedDiff: brokenDiff,
        affectedFiles: ["src/checkout.ts"],
      },
      {
        summary: "Broken diff attempt 2.",
        unifiedDiff: brokenDiff,
        affectedFiles: ["src/checkout.ts"],
      },
    ]);
    const fakeEmail = createInMemoryApprovalEmailPort();
    const fakeStep = createFakeWorkflowStep();

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      approvalEmail: fakeEmail,
      approvalConfig: {
        from: "alerts@example.test",
        to: "oncall@example.test",
        baseUrl: "https://server.example.test",
        tokenSecret: "test-workflow-approval-secret-0123456789",
      },
      workflowInstanceId: "wf-dry-run-fail-closed-1",
    });

    expect(result.status).toBe("dismissed");
    expect(result.isCodeBug).toBe(true);
    expect(fakeAi.calls).toHaveLength(3);
    expect(fakeEmail.sent).toHaveLength(0);
    expect(fakeStep.waitCalls).toHaveLength(0);
    expect(fakeStep.executedSteps).toEqual([
      "load-incident",
      "inspect-code",
      "diagnose-incident",
      "persist-diagnosis",
      "mark-dismissed",
    ]);

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("dismissed");

    const diagnoses = await listIncidentDiagnoses(testDb.db, incidentId);
    expect(diagnoses).toHaveLength(1);
    expect(diagnoses[0]?.isCodeBug).toBe(true);
    expect(diagnoses[0]?.unifiedDiff).toBeNull();
  });

  it("executes approved patch, persists patch metadata, marks patched, and tears down ephemeral Artifacts repo", async () => {
    const { userId, incidentId } = await seedIncident();
    const initialSource =
      "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n";
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts": initialSource,
      },
    });
    const fakeAi = createFakeWorkersAi([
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
    const artifactsWorkspace = createInMemoryArtifactsWorkspace();
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/checkout.ts": initialSource },
      commitSha: "feedface1234567890feedface1234567890abcd",
    });
    const githubPr = createInMemoryGitHubPrPort({ nextPrNumber: 42 });

    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        return {
          decision: "approved",
          decidedBy: "test-user-owner",
        };
      },
    });

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      patching: {
        artifactsWorkspace,
        gitRuntime,
        githubPr,
      },
      workflowInstanceId: "wf-patched-1",
    });

    expect(result.status).toBe("patched");
    expect(result.decision).toBe("approved");
    expect(result.patch).toMatchObject({
      commitSha: "feedface1234567890feedface1234567890abcd",
      prNumber: 42,
      prUrl: "https://github.com/acme/checkout/pull/42",
      filesModified: ["src/checkout.ts"],
      teardownCompleted: true,
    });
    expect(result.patch?.branchName).toMatch(/^juryrigg\/fix-/);

    expect(fakeStep.executedSteps).toEqual([
      "load-incident",
      "inspect-code",
      "diagnose-incident",
      "persist-diagnosis",
      "mark-awaiting-approval",
      "record-approval-decision",
      EXECUTE_APPROVED_PATCH_STEP_NAME,
      RECORD_PATCH_RESULT_STEP_NAME,
    ]);

    expect(artifactsWorkspace.forks).toHaveLength(1);
    expect(artifactsWorkspace.tokenMints).toHaveLength(1);
    expect(artifactsWorkspace.deletions).toHaveLength(1);
    expect(artifactsWorkspace.activeRepos.size).toBe(0);
    expect(gitRuntime.calls[0]?.pushUrl).toBe("https://github.com/acme/checkout.git");
    expect(gitRuntime.pushedCommits).toHaveLength(1);
    expect(githubPr.createdPrs).toHaveLength(1);
    expect(githubPr.createdPrs[0]?.baseBranch).toBe("main");

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("patched");
    expect(updatedIncident.patchBranch).toBe(result.patch?.branchName);
    expect(updatedIncident.patchCommitSha).toBe("feedface1234567890feedface1234567890abcd");
    expect(updatedIncident.patchPrUrl).toBe("https://github.com/acme/checkout/pull/42");
  });

  it("never touches Artifacts write, Git runtime, or GitHub PR APIs when human approval is rejected", async () => {
    const { userId, incidentId } = await seedIncident();
    const initialSource =
      "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n";
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts": initialSource,
      },
    });
    const fakeAi = createFakeWorkersAi([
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
    const artifactsWorkspace = createInMemoryArtifactsWorkspace();
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/checkout.ts": initialSource },
    });
    const githubPr = createInMemoryGitHubPrPort();

    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        return {
          decision: "rejected",
          decidedBy: "test-user-owner",
          reason: "Will fix manually",
        };
      },
    });

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      patching: {
        artifactsWorkspace,
        gitRuntime,
        githubPr,
      },
      workflowInstanceId: "wf-rejected-with-patching-1",
    });

    expect(result.status).toBe("rejected");
    expect(result.decision).toBe("rejected");
    expect(result.patch).toBeUndefined();
    expect(fakeStep.executedSteps).not.toContain(EXECUTE_APPROVED_PATCH_STEP_NAME);
    expect(fakeStep.executedSteps).not.toContain(RECORD_PATCH_RESULT_STEP_NAME);

    expect(artifactsWorkspace.forks).toHaveLength(0);
    expect(artifactsWorkspace.tokenMints).toHaveLength(0);
    expect(artifactsWorkspace.deletions).toHaveLength(0);
    expect(gitRuntime.calls).toHaveLength(0);
    expect(githubPr.createdPrs).toHaveLength(0);
    expect(githubPr.comments).toHaveLength(0);

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("rejected");
    expect(updatedIncident.patchBranch).toBeNull();
    expect(updatedIncident.patchCommitSha).toBeNull();
    expect(updatedIncident.patchPrUrl).toBeNull();
  });

  it("guarantees ephemeral Artifacts repo teardown when patch application or push throws", async () => {
    const { userId, incidentId } = await seedIncident();
    const initialSource =
      "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n";
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts": initialSource,
      },
    });
    const fakeAi = createFakeWorkersAi([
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
    const artifactsWorkspace = createInMemoryArtifactsWorkspace();
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/checkout.ts": initialSource },
      failOnPush: new Error("Simulated git push rejection"),
    });
    const githubPr = createInMemoryGitHubPrPort();

    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        return {
          decision: "approved",
          decidedBy: "test-user-owner",
        };
      },
    });

    await expect(
      runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
        db: testDb.db,
        artifacts,
        ai: fakeAi.port,
        patching: {
          artifactsWorkspace,
          gitRuntime,
          githubPr,
        },
        workflowInstanceId: "wf-patch-push-fail-1",
      }),
    ).rejects.toThrowError("Simulated git push rejection");

    expect(artifactsWorkspace.forks).toHaveLength(1);
    expect(artifactsWorkspace.deletions).toHaveLength(1);
    expect(artifactsWorkspace.activeRepos.size).toBe(0);
    expect(githubPr.createdPrs).toHaveLength(0);

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("approved");
    expect(updatedIncident.patchBranch).toBeNull();
    expect(updatedIncident.patchCommitSha).toBeNull();
    expect(updatedIncident.patchPrUrl).toBeNull();
  });

  it("guarantees ephemeral Artifacts repo teardown when GitHub PR creation throws", async () => {
    const { userId, incidentId } = await seedIncident();
    const initialSource =
      "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n";
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts": initialSource,
      },
    });
    const fakeAi = createFakeWorkersAi([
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
    const artifactsWorkspace = createInMemoryArtifactsWorkspace();
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "src/checkout.ts": initialSource },
    });
    const githubPr = createInMemoryGitHubPrPort({
      failOnCreatePr: new Error("GitHub API 500"),
    });

    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        return {
          decision: "approved",
          decidedBy: "test-user-owner",
        };
      },
    });

    await expect(
      runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
        db: testDb.db,
        artifacts,
        ai: fakeAi.port,
        patching: {
          artifactsWorkspace,
          gitRuntime,
          githubPr,
        },
        workflowInstanceId: "wf-patch-pr-fail-1",
      }),
    ).rejects.toThrowError("GitHub API 500");

    expect(artifactsWorkspace.forks).toHaveLength(1);
    expect(artifactsWorkspace.deletions).toHaveLength(1);
    expect(artifactsWorkspace.activeRepos.size).toBe(0);

    const updatedIncident = await getIncidentById(testDb.db, userId, { id: incidentId });
    expect(updatedIncident.status).toBe("approved");
    expect(updatedIncident.patchBranch).toBeNull();
    expect(updatedIncident.patchCommitSha).toBeNull();
    expect(updatedIncident.patchPrUrl).toBeNull();
  });

  it("enriches github_webhook incidents missing stackTrace with GitHub Actions check logs for Clef 2, Artifacts, and Workers AI", async () => {
    const mapping = await createServiceMapping(testDb.db, "test-user-owner", {
      serviceName: "checkout-worker",
      githubOwner: "acme",
      githubRepo: "checkout",
      defaultBranch: "main",
      enabled: true,
    });

    const kv = createInMemoryDedupKv();
    const prCommitSha = "abcdef1234567890abcdef1234567890abcdef12";
    const ingested = await ingestGitHubWebhook(
      "check_run",
      {
        action: "completed",
        repository: {
          id: 12345,
          name: "checkout",
          full_name: "acme/checkout",
          owner: { login: "acme" },
        },
        check_run: {
          id: 777,
          name: "build",
          status: "completed",
          conclusion: "failure",
          head_sha: prCommitSha,
          completed_at: "2026-12-21T20:10:00Z",
          output: {
            title: "Build failed",
            summary: 'Check run "build" ended with failure',
          },
          pull_requests: [{ number: 12 }],
        },
      },
      { db: testDb.db, kv },
    );

    expect(ingested.accepted).toBe(true);
    const incidentId = ingested.incidentId!;

    const fetchedLogExcerpt = [
      "src/checkout.ts:2:16 - error TS2532: Object is possibly 'undefined'.",
      "##[error]Process completed with exit code 2.",
    ].join("\n");

    const fetchLogCalls: Array<{ owner: string; repo: string; commitSha: string }> = [];
    const githubCheckLogs = {
      async fetchFailedCheckLogs(input: { owner: string; repo: string; commitSha: string }) {
        fetchLogCalls.push(input);
        return fetchedLogExcerpt;
      },
    };

    const artifacts = createInMemoryArtifactsReader({
      [`acme/checkout@${prCommitSha}`]: {
        "src/checkout.ts":
          "export function calculateTotal(order?: { total: number }) {\n  return order.total;\n}\n",
      },
    });
    const fakeClef = createInMemoryClefTriageFake({
      errorCategory: "code_bug",
      isPatchableInCode: 0.94,
      severityScore: 2.1,
    });
    const fakeAi = createFakeWorkersAi([
      {
        isCodeBug: true,
        confidence: "high",
        reasoning: "order is possibly undefined in src/checkout.ts.",
        suspectedFiles: ["src/checkout.ts"],
      },
      {
        summary: "Guard against undefined order in calculateTotal.",
        unifiedDiff: VALID_UNIFIED_DIFF,
        affectedFiles: ["src/checkout.ts"],
      },
    ]);
    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        return { decision: "approved", decidedBy: mapping.userId };
      },
    });

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      clefTriage: fakeClef,
      githubCheckLogs,
      workflowInstanceId: "wf-gh-logs-enrich-1",
    });

    expect(fetchLogCalls).toEqual([{ owner: "acme", repo: "checkout", commitSha: prCommitSha }]);
    expect(fakeClef.calls[0]?.stackTrace).toBe(fetchedLogExcerpt);
    expect(artifacts.calls).toHaveLength(1);
    expect(artifacts.calls[0]?.filePath).toBe("src/checkout.ts");
    expect(artifacts.calls[0]?.repoRef.ref).toBe(prCommitSha);
    expect(fakeAi.calls[0]?.userPrompt).toContain("error TS2532");
    expect(result.status).toBe("approved");
    expect(result.filesReadCount).toBe(1);
  });

  it("does not call fetchFailedCheckLogs for cloudflare_logpush incidents that already have a stackTrace", async () => {
    const { incidentId } = await seedIncident();
    const fetchLogCalls: unknown[] = [];
    const artifacts = createInMemoryArtifactsReader({
      "acme/checkout@main": {
        "src/checkout.ts":
          "export function calculateTotal(order?: { total: number }) { return order?.total ?? 0; }",
      },
    });
    const fakeAi = createFakeWorkersAi([
      {
        isCodeBug: false,
        confidence: "high",
        reasoning: "No defect found.",
        suspectedFiles: ["src/checkout.ts"],
      },
    ]);
    const fakeStep = createFakeWorkflowStep();

    await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      githubCheckLogs: {
        async fetchFailedCheckLogs(input) {
          fetchLogCalls.push(input);
          return "should not be called";
        },
      },
      workflowInstanceId: "wf-cf-no-gh-logs-1",
    });

    expect(fetchLogCalls).toHaveLength(0);
  });

  it("resolves monorepo package-relative paths from CI logs and patches open PRs against the PR head branch while guarding defaultBranch", async () => {
    const mapping = await createServiceMapping(testDb.db, "test-user-owner", {
      serviceName: "monorepo-server",
      githubOwner: "acme",
      githubRepo: "monorepo",
      defaultBranch: "main",
      enabled: true,
    });

    const kv = createInMemoryDedupKv();
    const prCommitSha = "1122334455667788990011223344556677889900";
    const ingested = await ingestGitHubWebhook(
      "check_run",
      {
        action: "completed",
        repository: {
          id: 54321,
          name: "monorepo",
          full_name: "acme/monorepo",
          owner: { login: "acme" },
        },
        check_run: {
          id: 888,
          name: "build",
          status: "completed",
          conclusion: "failure",
          head_sha: prCommitSha,
          completed_at: "2026-12-21T21:00:00Z",
          output: {
            title: "Build failed",
            summary: 'Check run "build" ended with failure',
          },
          pull_requests: [{ number: 27 }],
        },
      },
      { db: testDb.db, kv },
    );

    expect(ingested.accepted).toBe(true);
    const incidentId = ingested.incidentId!;

    const monorepoLogExcerpt = [
      "Scope failed /home/runner/work/monorepo/monorepo/apps/server",
      '✘ [ERROR] Expected ")" but found ";"',
      'src/index.ts:2:28: ERROR: Expected ")" but found ";"',
      "##[error]Process completed with exit code 1.",
    ].join("\n");

    const brokenServerSource = [
      "export function greet(name: string) {",
      '  return console.log("hi", name;',
      "}",
      "",
    ].join("\n");

    const fixedMonorepoDiff = [
      "--- a/apps/server/src/index.ts",
      "+++ b/apps/server/src/index.ts",
      "@@ -1,3 +1,3 @@",
      " export function greet(name: string) {",
      '-  return console.log("hi", name;',
      '+  return console.log("hi", name);',
      " }",
    ].join("\n");

    const artifacts = createInMemoryArtifactsReader({
      [`acme/monorepo@${prCommitSha}`]: {
        "apps/server/src/index.ts": brokenServerSource,
        "apps/web/src/index.ts": "export const webApp = true;\n",
      },
    });
    const fakeAi = createFakeWorkersAi([
      {
        isCodeBug: true,
        confidence: "high",
        reasoning: "Missing closing parenthesis in apps/server/src/index.ts.",
        suspectedFiles: ["apps/server/src/index.ts"],
      },
      {
        summary: "Add missing closing parenthesis in apps/server/src/index.ts.",
        unifiedDiff: fixedMonorepoDiff,
        affectedFiles: ["apps/server/src/index.ts"],
      },
    ]);

    const prLookupCalls: Array<{ owner: string; repo: string; prNumber: number }> = [];
    const artifactsWorkspace = createInMemoryArtifactsWorkspace();
    const gitRuntime = createInMemoryGitPatchRuntime({
      initialFiles: { "apps/server/src/index.ts": brokenServerSource },
      commitSha: "cafebabe1234567890cafebabe1234567890abcd",
    });
    const githubPr = createInMemoryGitHubPrPort();

    const fakeStep = createFakeWorkflowStep({
      async onWaitForEvent() {
        return { decision: "approved", decidedBy: mapping.userId };
      },
    });

    const result = await runIncidentWorkflowSteps({ incidentId }, fakeStep.step, {
      db: testDb.db,
      artifacts,
      ai: fakeAi.port,
      githubCheckLogs: {
        async fetchFailedCheckLogs() {
          return monorepoLogExcerpt;
        },
      },
      githubPrMetadata: {
        async getPullRequestHeadBranch(input) {
          prLookupCalls.push(input);
          return "feat/pr-27-broken-syntax";
        },
      },
      patching: {
        artifactsWorkspace,
        gitRuntime,
        githubPr,
      },
      workflowInstanceId: "wf-monorepo-pr-patch-1",
    });

    expect(result.status).toBe("patched");
    expect(result.filesReadCount).toBe(2);
    expect(fakeAi.calls[0]?.userPrompt).toContain("apps/server/src/index.ts");
    expect(fakeAi.calls[1]?.userPrompt).toContain("apps/server/src/index.ts");
    expect(prLookupCalls).toEqual([{ owner: "acme", repo: "monorepo", prNumber: 27 }]);
    expect(artifactsWorkspace.forks[0]?.baseBranch).toBe("feat/pr-27-broken-syntax");
    expect(gitRuntime.calls[0]?.baseBranch).toBe("feat/pr-27-broken-syntax");
    expect(gitRuntime.calls[0]?.targetBranch).toMatch(/^juryrigg\/fix-/);
    expect(gitRuntime.calls[0]?.targetBranch).not.toBe("main");
    expect(githubPr.comments).toHaveLength(1);
    expect(githubPr.comments[0]?.prNumber).toBe(27);
    expect(githubPr.createdPrs).toHaveLength(0);
    expect(result.patch?.filesModified).toEqual(["apps/server/src/index.ts"]);
  });

  it("clones from GitHub in createWorkflowPatchingDeps when patching a non-default PR branch not present in the main-only Artifacts mirror", async () => {
    const applyPatchCalls: Array<{
      remoteUrl: string;
      authToken: string;
      authUsername?: string;
      pushUrl?: string;
      baseBranch: string;
      targetBranch: string;
    }> = [];

    const fakeArtifactsBinding = {
      async get() {
        return {
          async fork(name: string) {
            return {
              id: `fork-${name}`,
              name,
              description: null,
              defaultBranch: "main",
              remote: `https://artifacts.example.test/${name}.git`,
              token: "unused-fork-token",
            };
          },
          async createToken() {
            return {
              id: "tok-1",
              plaintext: "art_write_token?expires=1893456000",
              scope: "write" as const,
              expiresAt: "2030-01-01T00:00:00Z",
            };
          },
        };
      },
      async delete() {
        return true;
      },
    };

    const deps = createWorkflowPatchingDeps(
      {
        ARTIFACTS: fakeArtifactsBinding as unknown as Artifacts,
        GITHUB_TOKEN: "ghp_pr_clone_test_token_12345",
      } as IncidentWorkflowRuntimeEnv,
      {
        createGitRuntime: () => ({
          async applyPatchAndPush(input) {
            applyPatchCalls.push({
              remoteUrl: input.remoteUrl,
              authToken: input.authToken,
              authUsername: input.authUsername,
              pushUrl: input.pushUrl,
              baseBranch: input.baseBranch,
              targetBranch: input.targetBranch,
            });
            return {
              commitSha: "deadbeef1234567890deadbeef1234567890abcd",
              branch: input.targetBranch,
              modifiedFiles: ["apps/server/src/index.ts"],
              deletedFiles: [],
            };
          },
        }),
      },
    );

    const fork = await deps.artifactsWorkspace.createShallowFork({
      owner: "acme",
      repo: "monorepo",
      baseBranch: "feat/pr-27-broken-syntax",
      ephemeralName: "juryrigg-patch-acme-monorepo-inc-27",
    });

    const commit = await deps.gitRuntime.applyCommitAndPush({
      cloneUrl: fork.cloneUrl,
      gitToken: "art_write_token",
      pushUrl: "https://github.com/acme/monorepo.git",
      baseBranch: "feat/pr-27-broken-syntax",
      targetBranch: "juryrigg/fix-inc-27",
      unifiedDiff: VALID_UNIFIED_DIFF,
      commitMessage: "fix: resolve syntax error",
      author: { name: "Juryrigg Bot", email: "juryrigg@users.noreply.github.com" },
      maxTreeBytes: 25 * 1024 * 1024,
    });

    await deps.artifactsWorkspace.deleteEphemeralRepo({ ephemeralName: fork.ephemeralName });

    expect(commit.branchName).toBe("juryrigg/fix-inc-27");
    expect(applyPatchCalls).toHaveLength(1);
    expect(applyPatchCalls[0]).toEqual({
      remoteUrl: "https://github.com/acme/monorepo.git",
      authToken: "ghp_pr_clone_test_token_12345",
      authUsername: "x-access-token",
      pushUrl: "https://github.com/acme/monorepo.git",
      baseBranch: "feat/pr-27-broken-syntax",
      targetBranch: "juryrigg/fix-inc-27",
    });
  });
});

describe("Cloudflare binding adapters", () => {
  it("falls back safely or throws clearly when ARTIFACTS binding is unconfigured", async () => {
    const repo = { owner: "acme", repo: "checkout", ref: "main" };

    const safeAdapter = createArtifactsReaderAdapter(undefined);
    expect(await safeAdapter.readFile(repo, "src/checkout.ts")).toBeNull();

    const strictAdapter = createArtifactsReaderAdapter(undefined, { onUnconfigured: "throw" });
    await expect(strictAdapter.readFile(repo, "src/checkout.ts")).rejects.toThrowError(
      ArtifactsAdapterError,
    );
  });

  it("reads files via repo.readFile(), disposes handle, and maps NOT_FOUND to null", async () => {
    let disposed = false;
    const binding: ArtifactsReadOnlyBinding = {
      async get(name) {
        if (name === "missing--repo") {
          const err = new Error("Not found") as Error & { code: string };
          err.code = "NOT_FOUND";
          throw err;
        }
        return {
          async readFile({ ref, path }) {
            if (ref === "main" && path === "src/checkout.ts") {
              return new Blob(["export const ok = true;"]);
            }
            return null;
          },
          [Symbol.dispose]() {
            disposed = true;
          },
        };
      },
    };

    const adapter = createArtifactsReaderAdapter(binding);
    const content = await adapter.readFile(
      { owner: "acme", repo: "checkout", ref: "main" },
      "src/checkout.ts",
    );
    expect(content).toBe("export const ok = true;");
    expect(disposed).toBe(true);

    const missingRepo = await adapter.readFile(
      { owner: "missing", repo: "repo", ref: "main" },
      "src/checkout.ts",
    );
    expect(missingRepo).toBeNull();
  });

  it("throws WorkersAiAdapterError when AI binding is unconfigured and parses chat outputs when configured", async () => {
    const schema = z.strictObject({ ok: z.boolean() });
    const unconfigured = createWorkersAiAdapter(undefined);

    await expect(
      unconfigured.runStructuredPrompt({
        model: "@cf/qwen/qwen2.5-coder-32b-instruct",
        systemPrompt: "sys",
        userPrompt: "usr",
        schema,
      }),
    ).rejects.toThrowError(WorkersAiAdapterError);

    const responseStyleAi = createWorkersAiAdapter({
      async run() {
        return { response: '{"ok": true}' };
      },
    });
    expect(
      await responseStyleAi.runStructuredPrompt({
        model: "@cf/qwen/qwen2.5-coder-32b-instruct",
        systemPrompt: "sys",
        userPrompt: "usr",
        schema,
      }),
    ).toEqual({ ok: true });

    const choicesStyleAi = createWorkersAiAdapter({
      async run() {
        return { choices: [{ message: { content: '{"ok": false}' } }] };
      },
    });
    expect(
      await choicesStyleAi.runStructuredPrompt({
        model: "@cf/qwen/qwen2.5-coder-32b-instruct",
        systemPrompt: "sys",
        userPrompt: "usr",
        schema,
      }),
    ).toEqual({ ok: false });
  });
});
