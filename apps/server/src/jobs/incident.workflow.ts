import {
  inspectIncidentCode,
  type ArtifactRepoRef,
  type ArtifactsReaderPort,
  type InspectCodeLimitsInput,
  type InspectIncidentCodeResult,
} from "@Juryrigg/api/modules/artifacts/index";
import {
  runTwoPassDiagnosis,
  type DiagnosisContext,
  type TwoPassDiagnosisResult,
  type WorkersAiPort,
} from "@Juryrigg/api/modules/diagnosis/index";
import {
  persistIncidentDiagnosis,
  startIncidentDiagnosis,
  updateIncidentStatus,
} from "@Juryrigg/api/modules/incidents/incidents.service";
import { createDb, type Database } from "@Juryrigg/db";
import type { IncidentSource } from "@Juryrigg/db/schema/incidents";
import type { IncidentWorkflowParams, ServerEnv } from "@Juryrigg/infra/alchemy.run";
import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
  type WorkflowStepEvent,
  type WorkflowTimeoutDuration,
} from "cloudflare:workers";
import { log } from "evlog";
import { z } from "zod";

import { createWorkersAiAdapter } from "../adapters/ai";
import { createArtifactsReaderAdapter } from "../adapters/artifacts";
import { initServerLogger } from "../http/middleware/logging";

export type { IncidentWorkflowParams } from "@Juryrigg/infra/alchemy.run";

export const HUMAN_APPROVAL_STEP_NAME = "human-approval";
export const HUMAN_APPROVAL_EVENT_TYPE = "human-approval";
export const HUMAN_APPROVAL_TIMEOUT = "24 hours" as const;

export const humanApprovalEventPayloadSchema = z.strictObject({
  decision: z.enum(["approved", "rejected"]),
  decidedBy: z.string().trim().min(1).optional(),
  reason: z.string().trim().min(1).optional(),
});

export type HumanApprovalEventPayload = z.infer<typeof humanApprovalEventPayloadSchema>;

export type IncidentWorkflowErrorCode = "INCIDENT_NOT_FOUND";

export class IncidentWorkflowError extends Error {
  readonly code: IncidentWorkflowErrorCode;

  constructor(code: IncidentWorkflowErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "IncidentWorkflowError";
    this.code = code;
  }
}

export interface IncidentWorkflowStep {
  do<T extends Rpc.Serializable<T>>(name: string, callback: () => Promise<T>): Promise<T>;
  waitForEvent<T extends Rpc.Serializable<T>>(
    name: string,
    options: {
      type: string;
      timeout?: WorkflowTimeoutDuration | number;
    },
  ): Promise<WorkflowStepEvent<T>>;
}

export interface IncidentWorkflowDeps {
  db: Database;
  artifacts: ArtifactsReaderPort;
  ai: WorkersAiPort;
  workflowInstanceId: string;
  model?: string;
  inspectLimits?: InspectCodeLimitsInput;
  now?: () => Date;
  generateId?: () => string;
}

export interface IncidentWorkflowResult {
  incidentId: string;
  diagnosisId: string;
  isCodeBug: boolean;
  status: "dismissed" | "approved" | "rejected";
  filesReadCount: number;
  estimatedOps: number;
  decision?: "approved" | "rejected";
}

interface LoadedIncidentContext {
  incidentId: string;
  source: IncidentSource;
  prNumber: number | null;
  title: string;
  errorMessage: string;
  stackTrace: string | null;
  serviceName: string;
  repo: ArtifactRepoRef | null;
}

function toDiagnosisSource(
  source: IncidentSource,
  prNumber: number | null,
): DiagnosisContext["source"] {
  if (source === "cloudflare_logpush") {
    return "cloudflare_logpush";
  }
  return prNumber !== null ? "github_pull_request" : "github_check_run";
}

export type IncidentWorkflowRuntimeEnv = ServerEnv & {
  ARTIFACTS?: Artifacts;
  AI?: Ai;
};

function resolveRepoTarget(
  incident: {
    githubOwner: string | null;
    githubRepo: string | null;
    commitSha: string | null;
  },
  serviceMapping: {
    githubOwner: string;
    githubRepo: string;
    defaultBranch: string;
  } | null,
): ArtifactRepoRef | null {
  const owner = incident.githubOwner ?? serviceMapping?.githubOwner ?? null;
  const repo = incident.githubRepo ?? serviceMapping?.githubRepo ?? null;
  if (!owner || !repo) {
    return null;
  }

  const ref = incident.commitSha ?? serviceMapping?.defaultBranch ?? "main";
  return { owner, repo, ref };
}

/**
 * Pure, testable orchestration runner for `IncidentWorkflow`.
 * Executes all durable steps via the supplied `step` interface and injectable
 * dependencies (`db`, `artifacts`, `ai`) so workflow logic can be unit-tested
 * without remote Cloudflare bindings (ADR-007).
 */
export async function runIncidentWorkflowSteps(
  params: IncidentWorkflowParams,
  step: IncidentWorkflowStep,
  deps: IncidentWorkflowDeps,
): Promise<IncidentWorkflowResult> {
  const now = deps.now ?? (() => new Date());

  const loaded = await step.do<LoadedIncidentContext>("load-incident", async () => {
    const started = await startIncidentDiagnosis(
      deps.db,
      params.incidentId,
      deps.workflowInstanceId,
      now(),
    );

    if (!started) {
      throw new IncidentWorkflowError(
        "INCIDENT_NOT_FOUND",
        `Incident "${params.incidentId}" was not found.`,
      );
    }

    const repo = resolveRepoTarget(started.incident, started.serviceMapping);
    const serviceName =
      started.incident.serviceName ??
      started.serviceMapping?.serviceName ??
      (repo ? `${repo.owner}/${repo.repo}` : "unknown-service");

    return {
      incidentId: started.incident.id,
      source: started.incident.source,
      prNumber: started.incident.prNumber,
      title: started.incident.title,
      errorMessage: started.incident.errorMessage,
      stackTrace: started.incident.stackTrace,
      serviceName,
      repo,
    };
  });

  log.info({
    workflow: "IncidentWorkflow",
    step: "load-incident",
    incidentId: loaded.incidentId,
    workflowInstanceId: deps.workflowInstanceId,
    serviceName: loaded.serviceName,
    hasRepo: loaded.repo !== null,
  });

  const inspection = await step.do<InspectIncidentCodeResult>("inspect-code", async () => {
    if (!loaded.repo) {
      return {
        files: [],
        filesReadCount: 0,
        skippedPaths: [],
        estimatedOps: 0,
      };
    }

    return inspectIncidentCode(
      {
        repo: loaded.repo,
        stackTrace: loaded.stackTrace ?? undefined,
        changedFiles: [],
        candidatePaths: [],
      },
      deps.artifacts,
      deps.inspectLimits,
    );
  });

  log.info({
    workflow: "IncidentWorkflow",
    step: "inspect-code",
    incidentId: loaded.incidentId,
    workflowInstanceId: deps.workflowInstanceId,
    filesReadCount: inspection.filesReadCount,
    estimatedOps: inspection.estimatedOps,
    skippedCount: inspection.skippedPaths.length,
  });

  const diagnosis = await step.do<TwoPassDiagnosisResult>("diagnose-incident", async () => {
    return runTwoPassDiagnosis(
      {
        title: loaded.title,
        errorMessage: loaded.errorMessage,
        stackTrace: loaded.stackTrace,
        source: toDiagnosisSource(loaded.source, loaded.prNumber),
        serviceName: loaded.serviceName,
        fileSnippets: inspection.files.map((file) => ({
          path: file.path,
          content: file.content,
        })),
      },
      { ai: deps.ai },
      { model: deps.model },
    );
  });

  const { diagnosisId } = await step.do<{ diagnosisId: string }>("persist-diagnosis", async () => {
    const created = await persistIncidentDiagnosis(deps.db, {
      id: deps.generateId?.(),
      incidentId: loaded.incidentId,
      isCodeBug: diagnosis.pass1.isCodeBug,
      confidence: diagnosis.pass1.confidence,
      reasoning: diagnosis.pass1.reasoning,
      summary: diagnosis.pass2?.summary ?? null,
      unifiedDiff: diagnosis.pass2?.unifiedDiff ?? null,
      affectedFiles: diagnosis.pass2?.affectedFiles ?? diagnosis.pass1.suspectedFiles,
      filesReadCount: inspection.filesReadCount,
      model: diagnosis.model,
      now: now(),
    });

    return { diagnosisId: created.id };
  });

  log.info({
    workflow: "IncidentWorkflow",
    step: "persist-diagnosis",
    incidentId: loaded.incidentId,
    workflowInstanceId: deps.workflowInstanceId,
    diagnosisId,
    isCodeBug: diagnosis.pass1.isCodeBug,
    confidence: diagnosis.pass1.confidence,
    model: diagnosis.model,
  });

  if (!diagnosis.pass1.isCodeBug) {
    await step.do<{ status: "dismissed" }>("mark-dismissed", async () => {
      await updateIncidentStatus(deps.db, loaded.incidentId, "dismissed", now());
      return { status: "dismissed" };
    });

    log.info({
      workflow: "IncidentWorkflow",
      step: "mark-dismissed",
      incidentId: loaded.incidentId,
      workflowInstanceId: deps.workflowInstanceId,
      status: "dismissed",
    });

    return {
      incidentId: loaded.incidentId,
      diagnosisId,
      isCodeBug: false,
      status: "dismissed",
      filesReadCount: inspection.filesReadCount,
      estimatedOps: inspection.estimatedOps,
    };
  }

  await step.do<{ status: "awaiting_approval" }>("mark-awaiting-approval", async () => {
    await updateIncidentStatus(deps.db, loaded.incidentId, "awaiting_approval", now());
    return { status: "awaiting_approval" };
  });

  log.info({
    workflow: "IncidentWorkflow",
    step: "mark-awaiting-approval",
    incidentId: loaded.incidentId,
    workflowInstanceId: deps.workflowInstanceId,
    status: "awaiting_approval",
  });

  const approvalEvent = await step.waitForEvent<HumanApprovalEventPayload>(
    HUMAN_APPROVAL_STEP_NAME,
    {
      type: HUMAN_APPROVAL_EVENT_TYPE,
      timeout: HUMAN_APPROVAL_TIMEOUT,
    },
  );

  const decision = await step.do<"approved" | "rejected">("record-approval-decision", async () => {
    const parsed = humanApprovalEventPayloadSchema.parse(approvalEvent.payload);
    await updateIncidentStatus(deps.db, loaded.incidentId, parsed.decision, now());
    return parsed.decision;
  });

  log.info({
    workflow: "IncidentWorkflow",
    step: "record-approval-decision",
    incidentId: loaded.incidentId,
    workflowInstanceId: deps.workflowInstanceId,
    status: decision,
    decision,
  });

  return {
    incidentId: loaded.incidentId,
    diagnosisId,
    isCodeBug: true,
    status: decision,
    filesReadCount: inspection.filesReadCount,
    estimatedOps: inspection.estimatedOps,
    decision,
  };
}

export class IncidentWorkflow extends WorkflowEntrypoint<
  IncidentWorkflowRuntimeEnv,
  IncidentWorkflowParams
> {
  override async run(
    event: Readonly<WorkflowEvent<IncidentWorkflowParams>>,
    step: WorkflowStep,
  ): Promise<IncidentWorkflowResult> {
    initServerLogger();

    const db = createDb(this.env);
    const artifacts = createArtifactsReaderAdapter(this.env.ARTIFACTS);
    const ai = createWorkersAiAdapter(this.env.AI);

    return runIncidentWorkflowSteps(event.payload, step, {
      db,
      artifacts,
      ai,
      workflowInstanceId: event.instanceId,
    });
  }
}
