import { computeIncidentFingerprint } from "./fingerprint";
import {
  cloudflareLogpushEventSchema,
  githubCheckRunWebhookSchema,
  githubPullRequestWebhookSchema,
  githubWorkflowRunWebhookSchema,
  normalizedIncidentEventSchema,
  type CloudflareLogEntry,
  type NormalizedIncidentEvent,
} from "./ingestion.schemas";

const ACTIONABLE_CLOUDFLARE_OUTCOMES = new Set([
  "exception",
  "exceededCpu",
  "exceededMemory",
  "scriptNotFound",
]);

const ACTIONABLE_PR_ACTIONS = new Set(["opened", "synchronize", "reopened"]);

const ACTIONABLE_CHECK_RUN_CONCLUSIONS = new Set(["failure", "timed_out"]);

const ACTIONABLE_WORKFLOW_RUN_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure"]);

const COMMIT_SHA_RE = /^[0-9a-fA-F]{7,40}$/;

const MAX_TITLE_LENGTH = 200;

export interface NormalizeOptions {
  now?: () => Date;
}

function truncateTitle(value: string): string {
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length <= MAX_TITLE_LENGTH) {
    return trimmed;
  }
  return `${trimmed.slice(0, MAX_TITLE_LENGTH - 3)}...`;
}

function formatLogMessage(entry: CloudflareLogEntry): string {
  return entry.message
    .map((part) => (part === null ? "null" : String(part)))
    .join(" ")
    .trim();
}

function extractErrorLogText(logs: readonly CloudflareLogEntry[]): string | null {
  for (const entry of logs) {
    if (entry.level === "error") {
      const text = formatLogMessage(entry);
      if (text.length > 0) {
        return text;
      }
    }
  }
  return null;
}

function extractStackFromLogs(logs: readonly CloudflareLogEntry[]): string | null {
  for (const entry of logs) {
    if (entry.level === "error") {
      const text = formatLogMessage(entry);
      if (text.includes("\n    at ") || text.includes("\nat ")) {
        return text;
      }
    }
  }
  return null;
}

/**
 * Validates and normalizes a Cloudflare Workers Logs / Logpush payload into a
 * `NormalizedIncidentEvent`, or returns `null` if the event is non-actionable.
 */
export async function normalizeCloudflareLogpushEvent(
  rawPayload: unknown,
): Promise<NormalizedIncidentEvent | null> {
  const payload = cloudflareLogpushEventSchema.parse(rawPayload);

  const firstException = payload.exceptions[0];
  const responseStatus = payload.event?.response?.status;
  const isServerErrorStatus = responseStatus !== undefined && responseStatus >= 500;
  const isActionableOutcome = ACTIONABLE_CLOUDFLARE_OUTCOMES.has(payload.outcome);

  if (!firstException && !isActionableOutcome && !isServerErrorStatus) {
    return null;
  }

  const errorLogText = extractErrorLogText(payload.logs);

  let title: string;
  let errorMessage: string;
  let stackTrace: string | null;

  if (firstException) {
    errorMessage = `${firstException.name}: ${firstException.message}`;
    title = truncateTitle(`${payload.scriptName}: ${errorMessage}`);
    stackTrace = firstException.stack ?? extractStackFromLogs(payload.logs);
  } else if (isServerErrorStatus) {
    const method = payload.event?.request?.method ?? "HTTP";
    title = truncateTitle(`${payload.scriptName}: ${method} ${responseStatus} server error`);
    errorMessage = errorLogText ?? `Worker ${payload.scriptName} returned HTTP ${responseStatus}`;
    stackTrace = extractStackFromLogs(payload.logs);
  } else {
    title = truncateTitle(`${payload.scriptName}: Worker outcome ${payload.outcome}`);
    errorMessage =
      errorLogText ?? `Worker ${payload.scriptName} terminated with outcome ${payload.outcome}`;
    stackTrace = extractStackFromLogs(payload.logs);
  }

  const versionTag = payload.scriptVersion?.tag;
  const commitSha =
    payload.commitSha ?? (versionTag && COMMIT_SHA_RE.test(versionTag) ? versionTag : null);

  const occurredAt = new Date(payload.eventTimestampMs).toISOString();
  const fingerprint = await computeIncidentFingerprint({
    source: "cloudflare_logpush",
    serviceName: payload.scriptName,
    errorMessage,
    stackTrace,
  });

  return normalizedIncidentEventSchema.parse({
    source: "cloudflare_logpush",
    serviceName: payload.scriptName,
    githubOwner: payload.githubOwner ?? null,
    githubRepo: payload.githubRepo ?? null,
    title,
    errorMessage,
    stackTrace,
    commitSha,
    prNumber: null,
    occurredAt,
    fingerprint,
  });
}

/**
 * Validates and normalizes a GitHub `pull_request` webhook payload.
 * Returns `null` for non-actionable actions (e.g. `closed`, `labeled`, `edited`).
 */
export async function normalizeGitHubPullRequestEvent(
  rawPayload: unknown,
  options: NormalizeOptions = {},
): Promise<NormalizedIncidentEvent | null> {
  const payload = githubPullRequestWebhookSchema.parse(rawPayload);

  if (!ACTIONABLE_PR_ACTIONS.has(payload.action)) {
    return null;
  }

  const now = options.now ?? (() => new Date());
  const occurredAt =
    payload.pull_request.updated_at ?? payload.pull_request.created_at ?? now().toISOString();
  const title = truncateTitle(`PR #${payload.pull_request.number}: ${payload.pull_request.title}`);
  const errorMessage = `Pull request ${payload.action}: ${payload.pull_request.title}`;

  const fingerprint = await computeIncidentFingerprint({
    source: "github_pull_request",
    serviceName: payload.repository.full_name,
    errorMessage: payload.pull_request.title,
    contextKey: `pr:${payload.pull_request.number}:sha:${payload.pull_request.head.sha}`,
  });

  return normalizedIncidentEventSchema.parse({
    source: "github_pull_request",
    serviceName: payload.repository.full_name,
    githubOwner: payload.repository.owner.login,
    githubRepo: payload.repository.name,
    title,
    errorMessage,
    stackTrace: null,
    commitSha: payload.pull_request.head.sha,
    prNumber: payload.pull_request.number,
    occurredAt,
    fingerprint,
  });
}

/**
 * Validates and normalizes a GitHub `check_run` webhook payload.
 * Returns `null` unless the check run is completed with a failure conclusion.
 */
export async function normalizeGitHubCheckRunEvent(
  rawPayload: unknown,
  options: NormalizeOptions = {},
): Promise<NormalizedIncidentEvent | null> {
  const payload = githubCheckRunWebhookSchema.parse(rawPayload);

  if (
    payload.action !== "completed" ||
    payload.check_run.status !== "completed" ||
    payload.check_run.conclusion === null ||
    !ACTIONABLE_CHECK_RUN_CONCLUSIONS.has(payload.check_run.conclusion)
  ) {
    return null;
  }

  const now = options.now ?? (() => new Date());
  const occurredAt =
    payload.check_run.completed_at ?? payload.check_run.started_at ?? now().toISOString();

  const outputTitle = payload.check_run.output?.title?.trim();
  const outputSummary = payload.check_run.output?.summary?.trim();
  const outputText = payload.check_run.output?.text?.trim();

  const title = truncateTitle(`Check "${payload.check_run.name}" ${payload.check_run.conclusion}`);
  const errorMessage =
    outputTitle ||
    outputSummary ||
    `Check run "${payload.check_run.name}" ended with ${payload.check_run.conclusion}`;
  const stackTrace = outputText && outputText.length > 0 ? outputText : null;
  const prNumber = payload.check_run.pull_requests[0]?.number ?? null;

  const fingerprint = await computeIncidentFingerprint({
    source: "github_check_run",
    serviceName: payload.repository.full_name,
    errorMessage,
    stackTrace,
    contextKey: `check:${payload.check_run.name}`,
  });

  return normalizedIncidentEventSchema.parse({
    source: "github_check_run",
    serviceName: payload.repository.full_name,
    githubOwner: payload.repository.owner.login,
    githubRepo: payload.repository.name,
    title,
    errorMessage,
    stackTrace,
    commitSha: payload.check_run.head_sha,
    prNumber,
    occurredAt,
    fingerprint,
  });
}

/**
 * Validates and normalizes a GitHub `workflow_run` webhook payload.
 * Returns `null` unless the workflow run is completed with a failure conclusion.
 */
export async function normalizeGitHubWorkflowRunEvent(
  rawPayload: unknown,
  options: NormalizeOptions = {},
): Promise<NormalizedIncidentEvent | null> {
  const payload = githubWorkflowRunWebhookSchema.parse(rawPayload);

  if (
    payload.action !== "completed" ||
    payload.workflow_run.status !== "completed" ||
    payload.workflow_run.conclusion === null ||
    !ACTIONABLE_WORKFLOW_RUN_CONCLUSIONS.has(payload.workflow_run.conclusion)
  ) {
    return null;
  }

  const now = options.now ?? (() => new Date());
  const occurredAt =
    payload.workflow_run.updated_at ?? payload.workflow_run.created_at ?? now().toISOString();

  const title = truncateTitle(
    `Workflow "${payload.workflow_run.name}" ${payload.workflow_run.conclusion}`,
  );
  const errorMessage = payload.workflow_run.display_title
    ? `Workflow "${payload.workflow_run.name}" ${payload.workflow_run.conclusion}: ${payload.workflow_run.display_title}`
    : `Workflow "${payload.workflow_run.name}" ended with ${payload.workflow_run.conclusion}`;
  const prNumber = payload.workflow_run.pull_requests[0]?.number ?? null;

  const fingerprint = await computeIncidentFingerprint({
    source: "github_workflow_run",
    serviceName: payload.repository.full_name,
    errorMessage,
    contextKey: `workflow:${payload.workflow_run.name}`,
  });

  return normalizedIncidentEventSchema.parse({
    source: "github_workflow_run",
    serviceName: payload.repository.full_name,
    githubOwner: payload.repository.owner.login,
    githubRepo: payload.repository.name,
    title,
    errorMessage,
    stackTrace: null,
    commitSha: payload.workflow_run.head_sha,
    prNumber,
    occurredAt,
    fingerprint,
  });
}

/**
 * Dispatches a GitHub webhook by `X-GitHub-Event` header name.
 * Returns `null` for unsupported event types or non-actionable payloads.
 */
export async function normalizeGitHubWebhookEvent(
  eventName: string,
  rawPayload: unknown,
  options: NormalizeOptions = {},
): Promise<NormalizedIncidentEvent | null> {
  switch (eventName) {
    case "pull_request":
      return normalizeGitHubPullRequestEvent(rawPayload, options);
    case "check_run":
      return normalizeGitHubCheckRunEvent(rawPayload, options);
    case "workflow_run":
      return normalizeGitHubWorkflowRunEvent(rawPayload, options);
    default:
      return null;
  }
}
