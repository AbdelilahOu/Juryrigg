import {
  buildApprovalEmail,
  createApprovalNonce,
  signApprovalToken,
  type ApprovalEmailPort,
} from "@Juryrigg/api/modules/approvals/index";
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
  recordIncidentPatchResult,
  startIncidentDiagnosis,
  updateIncidentStatus,
} from "@Juryrigg/api/modules/incidents/incidents.service";
import {
  executeApprovedPatch,
  type ArtifactsWorkspacePort,
  type GitHubPullRequestPort,
  type GitPatchRuntime,
  type PatchExecutionResult,
} from "@Juryrigg/api/modules/patching/index";
import { createDb, type Database } from "@Juryrigg/db";
import type { DiagnosisConfidence } from "@Juryrigg/db/schema/incident-diagnoses";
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
import { createArtifactsReaderAdapter, formatArtifactsRepoName } from "../adapters/artifacts";
import { createArtifactsWorkspaceAdapter } from "../adapters/artifacts-workspace";
import {
  createCloudflareClefTriageAdapter,
  DEFAULT_PATCHABLE_THRESHOLD,
  type ClefTriagePort,
  type ClefTriageResult,
} from "../adapters/clef";
import { createCloudflareEmailAdapter } from "../adapters/email";
import { createIsomorphicGitRuntime, GitRuntimeError } from "../adapters/git-runtime";
import {
  createGitHubAdapter,
  type GitHubCheckLogsPort,
  type GitHubPullRequestMetadataPort,
} from "../adapters/github";
import { initServerLogger } from "../http/middleware/logging";

export type { IncidentWorkflowParams } from "@Juryrigg/infra/alchemy.run";

export const SEND_APPROVAL_EMAIL_STEP_NAME = "send-approval-email";
export const HUMAN_APPROVAL_STEP_NAME = "human-approval";
export const HUMAN_APPROVAL_EVENT_TYPE = "human-approval";
export const HUMAN_APPROVAL_TIMEOUT = "24 hours" as const;
export const DEFAULT_APPROVAL_TOKEN_TTL_SECONDS = 24 * 60 * 60;
export const EXECUTE_APPROVED_PATCH_STEP_NAME = "execute-approved-patch";
export const RECORD_PATCH_RESULT_STEP_NAME = "record-patch-result";

export const humanApprovalEventPayloadSchema = z.strictObject({
  decision: z.enum(["approved", "rejected"]),
  decidedBy: z.string().trim().min(1).optional(),
  actor: z.string().trim().min(1).optional(),
  reason: z.string().trim().min(1).optional(),
});

export type HumanApprovalEventPayload = z.infer<typeof humanApprovalEventPayloadSchema>;

export type IncidentWorkflowErrorCode =
  | "INCIDENT_NOT_FOUND"
  | "PATCH_EXECUTION_PRECONDITION_FAILED";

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

export interface IncidentWorkflowApprovalConfig {
  from: string;
  to: string;
  baseUrl: string;
  tokenSecret: string;
  tokenTtlSeconds?: number;
}

export interface IncidentWorkflowPatchingDeps {
  artifactsWorkspace: ArtifactsWorkspacePort;
  gitRuntime: GitPatchRuntime;
  githubPr: GitHubPullRequestPort;
}

export interface IncidentWorkflowDeps {
  db: Database;
  artifacts: ArtifactsReaderPort;
  ai: WorkersAiPort;
  clefTriage?: ClefTriagePort;
  githubCheckLogs?: GitHubCheckLogsPort;
  githubPrMetadata?: GitHubPullRequestMetadataPort;
  patchableThreshold?: number;
  approvalEmail?: ApprovalEmailPort;
  approvalConfig?: IncidentWorkflowApprovalConfig;
  patching?: IncidentWorkflowPatchingDeps;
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
  status: "dismissed" | "approved" | "rejected" | "patched";
  filesReadCount: number;
  estimatedOps: number;
  decision?: "approved" | "rejected";
  patch?: PatchExecutionResult;
  triage?: ClefTriageResult;
}

interface LoadedIncidentContext {
  incidentId: string;
  source: IncidentSource;
  prNumber: number | null;
  commitSha: string | null;
  title: string;
  errorMessage: string;
  stackTrace: string | null;
  serviceName: string;
  repo: ArtifactRepoRef | null;
  defaultBranch: string;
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

function mapConfidenceToNumeric(confidence: DiagnosisConfidence): number {
  switch (confidence) {
    case "high":
      return 0.9;
    case "medium":
      return 0.65;
    case "low":
      return 0.35;
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function mapProbabilityToConfidence(probability: number): DiagnosisConfidence {
  if (probability >= 0.8) {
    return "high";
  }
  if (probability >= 0.5) {
    return "medium";
  }
  return "low";
}

function buildClefDismissalReasoning(triage: ClefTriageResult, patchableThreshold: number): string {
  const categoryProb = triage.categoryProbabilities[triage.errorCategory];
  const baseDetails = `category=${triage.errorCategory} (p=${categoryProb.toFixed(2)}, confidence=${triage.categoryConfidence.toFixed(2)}), is_patchable_in_code=${triage.isPatchableInCode.toFixed(2)} (threshold=${patchableThreshold.toFixed(2)}), severity=${triage.severityLevel} (score=${triage.severityScore.toFixed(2)})`;

  if (triage.errorCategory === "setup_or_config") {
    return `Clef 2 triage classified incident as a setup or configuration issue (${baseDetails}). Dismissed from automated code patching to avoid generating a bogus diff.`;
  }
  if (triage.errorCategory === "transient_external") {
    return `Clef 2 triage classified incident as a transient external failure (${baseDetails}). Dismissed without inspecting source files or running generative diagnosis.`;
  }
  if (triage.errorCategory === "not_actionable") {
    return `Clef 2 triage classified incident as not actionable (${baseDetails}). Dismissed without inspecting source files or running generative diagnosis.`;
  }
  return `Clef 2 triage classified incident as code_bug below patchable threshold (${baseDetails}). Dismissed from automated code patching.`;
}

function resolveClefDismissalConfidence(triage: ClefTriageResult): DiagnosisConfidence {
  const probability =
    triage.errorCategory === "code_bug"
      ? 1 - triage.isPatchableInCode
      : triage.categoryProbabilities[triage.errorCategory];
  return mapProbabilityToConfidence(probability);
}

/**
 * Pure, testable orchestration runner for `IncidentWorkflow`.
 * Executes all durable steps via the supplied `step` interface and injectable
 * dependencies (`db`, `artifacts`, `ai`, `clefTriage`) so workflow logic can be
 * unit-tested without remote Cloudflare bindings (ADR-007, ADR-009).
 */
export async function runIncidentWorkflowSteps(
  params: IncidentWorkflowParams,
  step: IncidentWorkflowStep,
  deps: IncidentWorkflowDeps,
): Promise<IncidentWorkflowResult> {
  const now = deps.now ?? (() => new Date());
  const patchableThreshold = deps.patchableThreshold ?? DEFAULT_PATCHABLE_THRESHOLD;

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
    const defaultBranch = started.serviceMapping?.defaultBranch ?? "main";
    const serviceName =
      started.incident.serviceName ??
      started.serviceMapping?.serviceName ??
      (repo ? `${repo.owner}/${repo.repo}` : "unknown-service");

    let stackTrace = started.incident.stackTrace;
    if (
      started.incident.source === "github_webhook" &&
      !stackTrace &&
      started.incident.commitSha &&
      repo &&
      deps.githubCheckLogs
    ) {
      try {
        const fetchedLogs = await deps.githubCheckLogs.fetchFailedCheckLogs({
          owner: repo.owner,
          repo: repo.repo,
          commitSha: started.incident.commitSha,
        });
        if (fetchedLogs) {
          stackTrace = fetchedLogs;
        }
      } catch {
        // Fail soft: workflow continues without enriched check logs
      }
    }

    return {
      incidentId: started.incident.id,
      source: started.incident.source,
      prNumber: started.incident.prNumber,
      commitSha: started.incident.commitSha,
      title: started.incident.title,
      errorMessage: started.incident.errorMessage,
      stackTrace,
      serviceName,
      repo,
      defaultBranch,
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

  let triage: ClefTriageResult | undefined;
  if (deps.clefTriage) {
    const clefTriage = deps.clefTriage;
    triage = await step.do<ClefTriageResult>("clef-triage", async () => {
      return clefTriage.triageIncident({
        title: loaded.title,
        errorMessage: loaded.errorMessage,
        stackTrace: loaded.stackTrace,
        source: loaded.source,
        serviceName: loaded.serviceName,
        prNumber: loaded.prNumber,
        hasRepo: loaded.repo !== null,
      });
    });

    const shouldProceed =
      triage.errorCategory === "code_bug" && triage.isPatchableInCode >= patchableThreshold;

    log.info({
      workflow: "IncidentWorkflow",
      step: "clef-triage",
      incidentId: loaded.incidentId,
      workflowInstanceId: deps.workflowInstanceId,
      model: triage.model,
      errorCategory: triage.errorCategory,
      isPatchableInCode: triage.isPatchableInCode,
      severityLevel: triage.severityLevel,
      severityScore: triage.severityScore,
      patchableThreshold,
      shouldProceed,
    });

    if (!shouldProceed) {
      const triageResult = triage;
      const confidence = resolveClefDismissalConfidence(triageResult);
      const reasoning = buildClefDismissalReasoning(triageResult, patchableThreshold);

      const { diagnosisId } = await step.do<{ diagnosisId: string }>(
        "persist-diagnosis",
        async () => {
          const created = await persistIncidentDiagnosis(deps.db, {
            id: deps.generateId?.(),
            incidentId: loaded.incidentId,
            isCodeBug: false,
            confidence,
            reasoning,
            summary: null,
            unifiedDiff: null,
            affectedFiles: [],
            filesReadCount: 0,
            model: triageResult.model,
            now: now(),
          });

          return { diagnosisId: created.id };
        },
      );

      log.info({
        workflow: "IncidentWorkflow",
        step: "persist-diagnosis",
        incidentId: loaded.incidentId,
        workflowInstanceId: deps.workflowInstanceId,
        diagnosisId,
        isCodeBug: false,
        confidence,
        model: triageResult.model,
      });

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
        filesReadCount: 0,
        estimatedOps: 0,
        triage: triageResult,
      };
    }
  }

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
        errorMessage: loaded.errorMessage,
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

  if (!diagnosis.pass1.isCodeBug || !diagnosis.pass2) {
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
      ...(diagnosis.skippedPatchReason ? { skippedPatchReason: diagnosis.skippedPatchReason } : {}),
    });

    return {
      incidentId: loaded.incidentId,
      diagnosisId,
      isCodeBug: diagnosis.pass1.isCodeBug,
      status: "dismissed",
      filesReadCount: inspection.filesReadCount,
      estimatedOps: inspection.estimatedOps,
      ...(triage ? { triage } : {}),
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

  if (deps.approvalEmail && deps.approvalConfig) {
    const approvalEmail = deps.approvalEmail;
    const approvalConfig = deps.approvalConfig;

    const emailDispatch = await step.do<{ sent: true; expiresAt: string }>(
      SEND_APPROVAL_EMAIL_STEP_NAME,
      async () => {
        const ttlSeconds = approvalConfig.tokenTtlSeconds ?? DEFAULT_APPROVAL_TOKEN_TTL_SECONDS;
        const exp = Math.floor(now().getTime() / 1000) + ttlSeconds;
        const expiresAt = new Date(exp * 1000).toISOString();

        const approveToken = await signApprovalToken(
          {
            incidentId: loaded.incidentId,
            diagnosisId,
            workflowInstanceId: deps.workflowInstanceId,
            action: "approve",
            nonce: createApprovalNonce(),
            exp,
          },
          approvalConfig.tokenSecret,
        );

        const rejectToken = await signApprovalToken(
          {
            incidentId: loaded.incidentId,
            diagnosisId,
            workflowInstanceId: deps.workflowInstanceId,
            action: "reject",
            nonce: createApprovalNonce(),
            exp,
          },
          approvalConfig.tokenSecret,
        );

        const baseUrl = normalizeBaseUrl(approvalConfig.baseUrl);
        const approveUrl = `${baseUrl}/approvals/${encodeURIComponent(approveToken)}`;
        const rejectUrl = `${baseUrl}/approvals/${encodeURIComponent(rejectToken)}`;

        const normalizedCommitSha =
          loaded.commitSha && loaded.commitSha.length >= 7 && loaded.commitSha.length <= 40
            ? loaded.commitSha
            : undefined;

        const emailMessage = buildApprovalEmail(
          {
            incidentId: loaded.incidentId,
            incidentTitle: loaded.title,
            incidentSummary: loaded.errorMessage,
            serviceName: loaded.serviceName,
            repoName: loaded.repo ? `${loaded.repo.owner}/${loaded.repo.repo}` : loaded.serviceName,
            ...(loaded.repo?.ref ? { ref: loaded.repo.ref } : {}),
            ...(loaded.prNumber && loaded.prNumber > 0 ? { prNumber: loaded.prNumber } : {}),
            ...(normalizedCommitSha ? { commitSha: normalizedCommitSha } : {}),
            ...(triage ? { severity: triage.severityLevel } : {}),
            confidence:
              triage?.isPatchableInCode ?? mapConfidenceToNumeric(diagnosis.pass1.confidence),
            diagnosisSummary: diagnosis.pass2?.summary ?? diagnosis.pass1.reasoning,
            unifiedDiff: diagnosis.pass2?.unifiedDiff ?? "(No diff generated)",
            approveUrl,
            rejectUrl,
            expiresAt,
          },
          {
            from: approvalConfig.from,
            to: approvalConfig.to,
          },
        );

        await approvalEmail.send(emailMessage);
        return { sent: true, expiresAt };
      },
    );

    log.info({
      workflow: "IncidentWorkflow",
      step: SEND_APPROVAL_EMAIL_STEP_NAME,
      incidentId: loaded.incidentId,
      workflowInstanceId: deps.workflowInstanceId,
      diagnosisId,
      expiresAt: emailDispatch.expiresAt,
    });
  }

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

  if (decision === "approved" && deps.patching) {
    const patching = deps.patching;

    const patchResult = await step.do<PatchExecutionResult>(
      EXECUTE_APPROVED_PATCH_STEP_NAME,
      async () => {
        if (!loaded.repo) {
          throw new IncidentWorkflowError(
            "PATCH_EXECUTION_PRECONDITION_FAILED",
            `Cannot execute approved patch for incident "${loaded.incidentId}": repository target is missing.`,
          );
        }

        const unifiedDiff = diagnosis.pass2?.unifiedDiff;
        if (!unifiedDiff) {
          throw new IncidentWorkflowError(
            "PATCH_EXECUTION_PRECONDITION_FAILED",
            `Cannot execute approved patch for incident "${loaded.incidentId}": Pass 2 unified diff is missing.`,
          );
        }

        let baseBranch = loaded.defaultBranch;
        if (loaded.prNumber && loaded.prNumber > 0 && deps.githubPrMetadata) {
          try {
            const prHeadBranch = await deps.githubPrMetadata.getPullRequestHeadBranch({
              owner: loaded.repo.owner,
              repo: loaded.repo.repo,
              prNumber: loaded.prNumber,
            });
            if (prHeadBranch) {
              baseBranch = prHeadBranch;
            }
          } catch {
            // Fail soft: fall back to defaultBranch
          }
        }

        return executeApprovedPatch(
          {
            incidentId: loaded.incidentId,
            owner: loaded.repo.owner,
            repo: loaded.repo.repo,
            baseBranch,
            defaultBranch: loaded.defaultBranch,
            unifiedDiff,
            diagnosisSummary: diagnosis.pass2?.summary ?? diagnosis.pass1.reasoning,
            ...(loaded.prNumber && loaded.prNumber > 0
              ? { existingPrNumber: loaded.prNumber }
              : {}),
          },
          {
            artifacts: patching.artifactsWorkspace,
            gitRuntime: patching.gitRuntime,
            github: patching.githubPr,
          },
        );
      },
    );

    log.info({
      workflow: "IncidentWorkflow",
      step: EXECUTE_APPROVED_PATCH_STEP_NAME,
      incidentId: loaded.incidentId,
      workflowInstanceId: deps.workflowInstanceId,
      patchBranch: patchResult.branchName,
      patchCommitSha: patchResult.commitSha,
      patchPrNumber: patchResult.prNumber,
      patchPrUrl: patchResult.prUrl,
      filesModifiedCount: patchResult.filesModified.length,
      teardownCompleted: patchResult.teardownCompleted,
    });

    await step.do<{ status: "patched" }>(RECORD_PATCH_RESULT_STEP_NAME, async () => {
      await recordIncidentPatchResult(
        deps.db,
        loaded.incidentId,
        {
          patchBranch: patchResult.branchName,
          patchCommitSha: patchResult.commitSha,
          patchPrUrl: patchResult.prUrl,
        },
        now(),
      );
      return { status: "patched" };
    });

    log.info({
      workflow: "IncidentWorkflow",
      step: RECORD_PATCH_RESULT_STEP_NAME,
      incidentId: loaded.incidentId,
      workflowInstanceId: deps.workflowInstanceId,
      status: "patched",
      patchBranch: patchResult.branchName,
      patchCommitSha: patchResult.commitSha,
      patchPrUrl: patchResult.prUrl,
    });

    return {
      incidentId: loaded.incidentId,
      diagnosisId,
      isCodeBug: true,
      status: "patched",
      filesReadCount: inspection.filesReadCount,
      estimatedOps: inspection.estimatedOps,
      decision,
      patch: patchResult,
      ...(triage ? { triage } : {}),
    };
  }

  return {
    incidentId: loaded.incidentId,
    diagnosisId,
    isCodeBug: true,
    status: decision,
    filesReadCount: inspection.filesReadCount,
    estimatedOps: inspection.estimatedOps,
    decision,
    ...(triage ? { triage } : {}),
  };
}

export interface CreateWorkflowPatchingDepsOverrides {
  createGitRuntime?: typeof createIsomorphicGitRuntime;
}

export function createWorkflowPatchingDeps(
  env: IncidentWorkflowRuntimeEnv,
  overrides: CreateWorkflowPatchingDepsOverrides = {},
): IncidentWorkflowPatchingDeps {
  const rawWorkspace = createArtifactsWorkspaceAdapter(env.ARTIFACTS, {
    githubToken: env.GITHUB_TOKEN,
  });
  const rawGitHub = createGitHubAdapter({ token: env.GITHUB_TOKEN });
  const createGitRuntime = overrides.createGitRuntime ?? createIsomorphicGitRuntime;
  const forkDefaultBranches = new Map<string, string>();
  const forkRemotesByName = new Map<string, string>();

  const artifactsWorkspace: ArtifactsWorkspacePort = {
    async createShallowFork(input) {
      const fork = await rawWorkspace.createShallowFork({
        sourceRepoName: formatArtifactsRepoName({
          owner: input.owner,
          repo: input.repo,
          ref: input.baseBranch,
        }),
        sourceRepo: {
          owner: input.owner,
          repo: input.repo,
          branch: input.baseBranch,
        },
        targetRepoName: input.ephemeralName,
        defaultBranchOnly: true,
      });

      forkDefaultBranches.set(fork.remote, fork.defaultBranch);
      forkRemotesByName.set(fork.name, fork.remote);

      return {
        ephemeralName: fork.name,
        cloneUrl: fork.remote,
      };
    },

    async mintWriteToken(input) {
      const minted = await rawWorkspace.mintWriteToken({
        repoName: input.ephemeralName,
        ttlSeconds: input.ttlSeconds,
      });

      return {
        token: minted.plaintext,
        expiresAt: minted.expiresAt,
      };
    },

    async deleteEphemeralRepo(input) {
      const remote = forkRemotesByName.get(input.ephemeralName);
      if (remote) {
        forkDefaultBranches.delete(remote);
        forkRemotesByName.delete(input.ephemeralName);
      }
      await rawWorkspace.deleteEphemeralRepo({
        repoName: input.ephemeralName,
      });
    },
  };

  const gitRuntime: GitPatchRuntime = {
    async applyCommitAndPush(input) {
      const runtime = createGitRuntime({
        maxRepoBytes: input.maxTreeBytes,
      });
      const pushUrl = input.pushUrl;
      const pushToken = input.pushToken ?? env.GITHUB_TOKEN;
      const pushUsername = input.pushUsername ?? "x-access-token";
      const forkDefaultBranch = forkDefaultBranches.get(input.cloneUrl);
      const canCloneFromGitHub = Boolean(pushUrl && pushToken && pushUrl !== input.cloneUrl);
      const cloneFromGitHubFirst = Boolean(
        canCloneFromGitHub && forkDefaultBranch && input.baseBranch !== forkDefaultBranch,
      );

      const runPatch = async (useGitHubClone: boolean) =>
        runtime.applyPatchAndPush({
          remoteUrl: useGitHubClone && pushUrl ? pushUrl : input.cloneUrl,
          authToken: useGitHubClone && pushToken ? pushToken : input.gitToken,
          ...(useGitHubClone ? { authUsername: pushUsername } : {}),
          ...(pushUrl
            ? {
                pushUrl,
                pushToken: pushToken ?? "",
                pushUsername,
              }
            : {}),
          baseBranch: input.baseBranch,
          targetBranch: input.targetBranch,
          unifiedDiff: input.unifiedDiff,
          commitMessage: input.commitMessage,
          author: input.author,
        });

      let pushed;
      if (cloneFromGitHubFirst) {
        pushed = await runPatch(true);
      } else {
        try {
          pushed = await runPatch(false);
        } catch (error) {
          if (
            canCloneFromGitHub &&
            error instanceof GitRuntimeError &&
            error.code === "GIT_OPERATION_FAILED"
          ) {
            pushed = await runPatch(true);
          } else {
            throw error;
          }
        }
      }

      return {
        branchName: pushed.branch,
        commitSha: pushed.commitSha,
        filesModified: [...pushed.modifiedFiles, ...pushed.deletedFiles],
      };
    },
  };

  const githubPr: GitHubPullRequestPort = {
    async createPullRequest(input) {
      const pr = await rawGitHub.createPullRequest(input);
      return {
        prNumber: pr.number,
        prUrl: pr.htmlUrl,
      };
    },

    async commentOnPullRequest(input) {
      const comment = await rawGitHub.commentOnPullRequest(input);
      return {
        prNumber: input.prNumber,
        prUrl: comment.htmlUrl,
      };
    },
  };

  return {
    artifactsWorkspace,
    gitRuntime,
    githubPr,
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
    const artifacts = createArtifactsReaderAdapter(this.env.ARTIFACTS, {
      githubToken: this.env.GITHUB_TOKEN,
    });
    const ai = createWorkersAiAdapter(this.env.AI);
    const clefTriage = createCloudflareClefTriageAdapter(this.env.AI);
    const githubAdapter = createGitHubAdapter({ token: this.env.GITHUB_TOKEN });
    const approvalEmail = createCloudflareEmailAdapter(this.env.EMAIL);
    const approvalConfig =
      this.env.APPROVAL_TOKEN_SECRET &&
      this.env.APPROVAL_FROM_EMAIL &&
      this.env.APPROVAL_TO_EMAIL &&
      this.env.BETTER_AUTH_URL
        ? {
            from: this.env.APPROVAL_FROM_EMAIL,
            to: this.env.APPROVAL_TO_EMAIL,
            baseUrl: this.env.BETTER_AUTH_URL,
            tokenSecret: this.env.APPROVAL_TOKEN_SECRET,
          }
        : undefined;
    const patching = createWorkflowPatchingDeps(this.env);

    return runIncidentWorkflowSteps(event.payload, step, {
      db,
      artifacts,
      ai,
      clefTriage,
      githubCheckLogs: githubAdapter,
      githubPrMetadata: githubAdapter,
      approvalEmail,
      approvalConfig,
      patching,
      workflowInstanceId: event.instanceId,
    });
  }
}
