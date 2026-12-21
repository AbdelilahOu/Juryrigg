import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";

import {
  Button,
  Card,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  ConfirmDialog,
  StatusBadge,
  type IncidentStatus,
} from "~/components/ui";

import { DiffViewer } from "./diff-viewer";
import type { IncidentSource } from "./incident-feed";
import { WorkflowTimeline } from "./workflow-timeline";

export interface IncidentDetailData {
  id: string;
  source: IncidentSource;
  status: IncidentStatus;
  title: string;
  errorMessage: string;
  stackTrace: string | null;
  serviceName: string | null;
  githubOwner: string | null;
  githubRepo: string | null;
  commitSha: string | null;
  prNumber: number | null;
  workflowInstanceId: string | null;
  patchBranch: string | null;
  patchCommitSha: string | null;
  patchPrUrl: string | null;
  occurrenceCount: number;
  firstSeenAt: Date | string;
  lastSeenAt: Date | string;
}

export interface IncidentDiagnosisItem {
  id: string;
  incidentId: string;
  isCodeBug: boolean;
  confidence: "low" | "medium" | "high";
  reasoning: string;
  summary: string | null;
  unifiedDiff: string | null;
  affectedFiles: string[];
  filesReadCount: number;
  model: string;
  createdAt: Date | string;
}

export interface IncidentDetailProps {
  incident: IncidentDetailData;
  diagnoses: readonly IncidentDiagnosisItem[];
  isDismissing?: boolean;
  onDismiss?: () => Promise<void> | void;
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function formatDateTime(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

const CONFIDENCE_BADGE_CLASS: Record<IncidentDiagnosisItem["confidence"], string> = {
  high: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  medium: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  low: "border-neutral-600/40 bg-neutral-800/80 text-neutral-300",
};

export function IncidentDetail(props: IncidentDetailProps): JSX.Element {
  const [dismissError, setDismissError] = createSignal<string | null>(null);
  const [localDismissing, setLocalDismissing] = createSignal(false);

  const latestDiagnosis = createMemo(() => props.diagnoses[0] ?? null);
  const canDismiss = () =>
    Boolean(props.onDismiss) &&
    props.incident.status !== "dismissed" &&
    props.incident.status !== "patched";
  const isBusyDismissing = () => Boolean(props.isDismissing) || localDismissing();
  const safePatchPrUrl = () =>
    isSafeHttpUrl(props.incident.patchPrUrl) ? props.incident.patchPrUrl : null;
  const repoLabel = () =>
    props.incident.githubOwner && props.incident.githubRepo
      ? `${props.incident.githubOwner}/${props.incident.githubRepo}`
      : null;

  const handleDismiss = async () => {
    if (!props.onDismiss || !canDismiss()) return;
    setDismissError(null);
    setLocalDismissing(true);
    try {
      await props.onDismiss();
    } catch (error) {
      setDismissError(error instanceof Error ? error.message : "Failed to dismiss incident.");
    } finally {
      setLocalDismissing(false);
    }
  };

  return (
    <div class="space-y-6">
      <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div class="space-y-2">
          <a
            href="/dashboard"
            class="inline-flex items-center gap-1 text-xs font-medium text-neutral-400 transition-colors hover:text-neutral-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
          >
            ← Back to Incidents
          </a>

          <div class="flex flex-wrap items-center gap-2.5">
            <h2 class="text-xl font-semibold tracking-tight text-neutral-100">
              {props.incident.title}
            </h2>
            <StatusBadge status={props.incident.status} />
          </div>

          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-400">
            <Show when={props.incident.serviceName}>
              {(service) => (
                <span class="rounded border border-neutral-800 bg-neutral-900 px-2 py-0.5 font-mono text-neutral-200">
                  {service()}
                </span>
              )}
            </Show>
            <Show when={repoLabel()}>
              {(repo) => <span class="font-mono text-neutral-300">{repo()}</span>}
            </Show>
            <span>
              {props.incident.occurrenceCount}{" "}
              {props.incident.occurrenceCount === 1 ? "occurrence" : "occurrences"}
            </span>
            <Show when={props.incident.commitSha}>
              {(sha) => <span class="font-mono text-neutral-400">commit {sha().slice(0, 7)}</span>}
            </Show>
            <Show when={props.incident.prNumber !== null}>
              <span class="font-mono text-neutral-400">PR #{props.incident.prNumber}</span>
            </Show>
            <span>Last seen {formatDateTime(props.incident.lastSeenAt)}</span>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-2">
          <Show when={safePatchPrUrl()}>
            {(prUrl) => (
              <Button
                href={prUrl()}
                target="_blank"
                rel="noopener noreferrer"
                variant="violet"
                size="sm"
                class="px-3.5 py-2"
              >
                Open Patch PR
              </Button>
            )}
          </Show>
          <Show when={props.onDismiss}>
            <ConfirmDialog
              title="Dismiss this incident?"
              description="Dismissing marks the incident as closed without opening or merging a patch PR."
              triggerLabel={isBusyDismissing() ? "Dismissing..." : "Dismiss Incident"}
              triggerVariant="secondary"
              triggerDisabled={!canDismiss() || isBusyDismissing()}
              confirmLabel="Confirm Dismiss"
              pendingAnnouncement="Dismissing incident"
              onConfirm={handleDismiss}
            />
          </Show>
        </div>
      </div>

      <Show when={dismissError()}>
        {(message) => (
          <p
            role="alert"
            class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
          >
            {message()}
          </p>
        )}
      </Show>

      <Card
        title="Workflow Progress"
        description={
          props.incident.workflowInstanceId
            ? `Workflow instance ${props.incident.workflowInstanceId}`
            : "Durable Cloudflare Workflow pipeline status"
        }
      >
        <WorkflowTimeline
          status={props.incident.status}
          diagnoses={props.diagnoses}
          patchPrUrl={props.incident.patchPrUrl}
        />
      </Card>

      <Show when={safePatchPrUrl()}>
        {(prUrl) => (
          <Card
            title="Patch Pull Request"
            description="Human-approved patch pushed to a feature branch (never merged automatically)."
            actions={
              <Button
                href={prUrl()}
                target="_blank"
                rel="noopener noreferrer"
                variant="violet"
                size="sm"
                class="bg-violet-600 text-white hover:bg-violet-500"
              >
                View on GitHub
              </Button>
            }
          >
            <div class="flex flex-wrap items-center gap-4 text-xs text-neutral-300">
              <Show when={props.incident.patchBranch}>
                {(branch) => (
                  <div>
                    <span class="text-neutral-500">Branch: </span>
                    <span class="font-mono text-neutral-200">{branch()}</span>
                  </div>
                )}
              </Show>
              <Show when={props.incident.patchCommitSha}>
                {(sha) => (
                  <div>
                    <span class="text-neutral-500">Commit: </span>
                    <span class="font-mono text-neutral-200">{sha().slice(0, 7)}</span>
                  </div>
                )}
              </Show>
              <div class="min-w-0 truncate">
                <span class="text-neutral-500">URL: </span>
                <a
                  href={prUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="font-mono text-violet-300 underline-offset-2 hover:underline"
                >
                  {prUrl()}
                </a>
              </div>
            </div>
          </Card>
        )}
      </Show>

      <Card
        title="Error & Stack Trace"
        description="Captured failure context from the alert source."
      >
        <div class="space-y-3">
          <div class="rounded-lg border border-rose-500/25 bg-rose-500/5 px-3.5 py-2.5 font-mono text-xs text-rose-200">
            {props.incident.errorMessage}
          </div>
          <Show
            when={props.incident.stackTrace}
            fallback={
              <p class="text-xs text-neutral-500">No stack trace captured for this incident.</p>
            }
          >
            {(stack) => (
              <Collapsible defaultOpen class="space-y-2">
                <CollapsibleTrigger>
                  <span>Stack Trace</span>
                </CollapsibleTrigger>
                <CollapsiblePanel>
                  <pre class="overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-950 p-4 font-mono text-xs leading-5 text-neutral-300">
                    {stack()}
                  </pre>
                </CollapsiblePanel>
              </Collapsible>
            )}
          </Show>
        </div>
      </Card>

      <Card
        title="AI Diagnosis"
        description={
          props.diagnoses.length > 1
            ? `Showing latest of ${props.diagnoses.length} diagnosis runs`
            : "Two-pass verification and patch synthesis"
        }
      >
        <Show
          when={latestDiagnosis()}
          fallback={
            <p class="text-sm text-neutral-400">
              No diagnosis recorded yet. Juryrigg will inspect relevant repository files once triage
              completes.
            </p>
          }
        >
          {(diagnosis) => {
            const estimatedOps = () => (diagnosis().filesReadCount * 0.01).toFixed(2);

            return (
              <div class="space-y-4">
                <div class="flex flex-wrap items-center gap-2">
                  <span
                    class={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                      diagnosis().isCodeBug
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        : "border-neutral-600/40 bg-neutral-800/80 text-neutral-300"
                    }`}
                  >
                    {diagnosis().isCodeBug ? "Code Bug Verified" : "Not a Code Bug"}
                  </span>

                  <span
                    class={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${
                      CONFIDENCE_BADGE_CLASS[diagnosis().confidence]
                    }`}
                  >
                    {diagnosis().confidence} confidence
                  </span>

                  <span class="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 font-mono text-xs text-sky-300">
                    {diagnosis().filesReadCount}{" "}
                    {diagnosis().filesReadCount === 1 ? "file" : "files"} read (~{estimatedOps()}{" "}
                    Artifacts ops)
                  </span>

                  <span class="rounded-full border border-neutral-800 bg-neutral-950 px-2.5 py-0.5 font-mono text-xs text-neutral-400">
                    {diagnosis().model}
                  </span>
                </div>

                <Show when={diagnosis().summary}>
                  {(summary) => (
                    <div class="space-y-1">
                      <h3 class="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                        Patch Summary
                      </h3>
                      <p class="text-sm text-neutral-100">{summary()}</p>
                    </div>
                  )}
                </Show>

                <div class="space-y-1">
                  <h3 class="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                    Root Cause Reasoning
                  </h3>
                  <p class="whitespace-pre-wrap text-sm leading-6 text-neutral-300">
                    {diagnosis().reasoning}
                  </p>
                </div>

                <Show when={diagnosis().affectedFiles.length > 0}>
                  <div class="space-y-1.5">
                    <h3 class="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                      Affected Files
                    </h3>
                    <ul class="flex flex-wrap gap-1.5">
                      <For each={diagnosis().affectedFiles}>
                        {(filePath) => (
                          <li class="rounded border border-neutral-800 bg-neutral-950 px-2 py-0.5 font-mono text-xs text-neutral-300">
                            {filePath}
                          </li>
                        )}
                      </For>
                    </ul>
                  </div>
                </Show>

                <Show when={diagnosis().unifiedDiff}>
                  {(diff) => <DiffViewer diff={diff()} title="Proposed Patch Diff" />}
                </Show>
              </div>
            );
          }}
        </Show>
      </Card>
    </div>
  );
}
