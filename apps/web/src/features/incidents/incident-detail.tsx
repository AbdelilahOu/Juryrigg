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
  high: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  low: "border-zinc-700 bg-zinc-900 text-zinc-400",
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

  const refDetails = () => {
    const parts: string[] = [];
    if (props.incident.prNumber !== null) {
      parts.push(`PR #${props.incident.prNumber}`);
    }
    if (props.incident.commitSha) {
      parts.push(`commit ${props.incident.commitSha.slice(0, 7)}`);
    }
    return parts.length > 0 ? parts.join(" · ") : null;
  };

  const metadataRows = createMemo(() => {
    const rows: Array<{ label: string; value: string }> = [
      { label: "INCIDENT", value: props.incident.id },
    ];
    if (props.incident.serviceName) {
      rows.push({ label: "SERVICE", value: props.incident.serviceName });
    }
    const repo = repoLabel();
    if (repo) {
      rows.push({ label: "REPO", value: repo });
    }
    const ref = refDetails();
    if (ref) {
      rows.push({ label: "REF", value: ref });
    }
    rows.push({
      label: "OCCURRENCES",
      value: `${props.incident.occurrenceCount} ${props.incident.occurrenceCount === 1 ? "occurrence" : "occurrences"}`,
    });
    const lastSeen = formatDateTime(props.incident.lastSeenAt);
    if (lastSeen) {
      rows.push({ label: "LAST SEEN", value: lastSeen });
    }
    return rows;
  });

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
    <div class="space-y-6 font-mono">
      <div class="rounded-none border border-zinc-800 bg-[#111113] p-5">
        <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div class="min-w-0 space-y-2.5">
            <a
              href="/dashboard"
              class="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500 transition-colors hover:text-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
            >
              ← Back to Incidents
            </a>

            <div class="flex flex-wrap items-center gap-2.5">
              <h2 class="text-lg font-bold tracking-tight text-zinc-50">{props.incident.title}</h2>
              <StatusBadge status={props.incident.status} />
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <Show when={safePatchPrUrl()}>
              {(prUrl) => (
                <Button
                  href={prUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="primary"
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

        <table class="mt-4 w-full border-collapse border-t border-b border-zinc-800">
          <tbody>
            <For each={metadataRows()}>
              {(row) => (
                <tr class="border-b border-zinc-800/60 last:border-b-0">
                  <th
                    scope="row"
                    class="w-32 py-1.5 pr-4 text-left align-top text-[11px] font-semibold uppercase tracking-[0.08em] whitespace-nowrap text-zinc-500"
                  >
                    {row.label}
                  </th>
                  <td class="py-1.5 text-xs break-words text-zinc-100">{row.value}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>

      <Show when={dismissError()}>
        {(message) => (
          <p
            role="alert"
            class="rounded-none border border-rose-500/40 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-300"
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
                variant="primary"
                size="sm"
              >
                View on GitHub
              </Button>
            }
          >
            <table class="w-full border-collapse border-t border-b border-zinc-800">
              <tbody>
                <Show when={props.incident.patchBranch}>
                  {(branch) => (
                    <tr class="border-b border-zinc-800/60">
                      <th
                        scope="row"
                        class="w-28 py-1.5 pr-4 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500"
                      >
                        BRANCH
                      </th>
                      <td class="py-1.5 text-xs text-zinc-100">{branch()}</td>
                    </tr>
                  )}
                </Show>
                <Show when={props.incident.patchCommitSha}>
                  {(sha) => (
                    <tr class="border-b border-zinc-800/60">
                      <th
                        scope="row"
                        class="w-28 py-1.5 pr-4 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500"
                      >
                        COMMIT
                      </th>
                      <td class="py-1.5 text-xs text-zinc-100">{sha().slice(0, 7)}</td>
                    </tr>
                  )}
                </Show>
                <tr>
                  <th
                    scope="row"
                    class="w-28 py-1.5 pr-4 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500"
                  >
                    URL
                  </th>
                  <td class="py-1.5 text-xs break-all">
                    <a
                      href={prUrl()}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-zinc-100 underline decoration-zinc-600 underline-offset-4 hover:decoration-zinc-200"
                    >
                      {prUrl()}
                    </a>
                  </td>
                </tr>
              </tbody>
            </table>
          </Card>
        )}
      </Show>

      <Card
        title="Error & Stack Trace"
        description="Captured failure context from the alert source."
      >
        <div class="space-y-3">
          <div class="rounded-none border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 font-mono text-xs text-rose-200">
            {props.incident.errorMessage}
          </div>
          <Show
            when={props.incident.stackTrace}
            fallback={
              <p class="font-mono text-xs text-zinc-500">
                No stack trace captured for this incident.
              </p>
            }
          >
            {(stack) => (
              <Collapsible defaultOpen class="space-y-2">
                <CollapsibleTrigger>
                  <span>Stack Trace</span>
                </CollapsibleTrigger>
                <CollapsiblePanel>
                  <pre class="overflow-x-auto rounded-none border border-zinc-800 bg-zinc-950 p-4 font-mono text-xs leading-5 text-zinc-300">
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
            <p class="font-mono text-xs text-zinc-400">
              No diagnosis recorded yet. Juryrigg will inspect relevant repository files once triage
              completes.
            </p>
          }
        >
          {(diagnosis) => {
            const estimatedOps = () => (diagnosis().filesReadCount * 0.01).toFixed(2);

            return (
              <div class="space-y-5">
                <div class="flex flex-wrap items-center gap-2">
                  <span
                    class={`inline-flex items-center rounded-none border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] ${
                      diagnosis().isCodeBug
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                        : "border-zinc-700 bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    {diagnosis().isCodeBug ? "Code Bug Verified" : "Not a Code Bug"}
                  </span>

                  <span
                    class={`inline-flex items-center rounded-none border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] ${
                      CONFIDENCE_BADGE_CLASS[diagnosis().confidence]
                    }`}
                  >
                    {diagnosis().confidence} confidence
                  </span>

                  <span class="rounded-none border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                    {diagnosis().filesReadCount}{" "}
                    {diagnosis().filesReadCount === 1 ? "file" : "files"} read (~{estimatedOps()}{" "}
                    Artifacts ops)
                  </span>

                  <span class="rounded-none border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                    {diagnosis().model}
                  </span>
                </div>

                <Show when={diagnosis().summary}>
                  {(summary) => (
                    <div class="space-y-1.5 border-t border-zinc-800 pt-4">
                      <h3 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
                        Patch Summary
                      </h3>
                      <p class="text-[13px] text-zinc-50">{summary()}</p>
                    </div>
                  )}
                </Show>

                <div class="space-y-1.5 border-t border-zinc-800 pt-4">
                  <h3 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
                    Root Cause Reasoning
                  </h3>
                  <p class="whitespace-pre-wrap text-[13px] leading-6 text-zinc-300">
                    {diagnosis().reasoning}
                  </p>
                </div>

                <Show when={diagnosis().affectedFiles.length > 0}>
                  <div class="space-y-2 border-t border-zinc-800 pt-4">
                    <h3 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
                      Affected Files
                    </h3>
                    <ul class="flex flex-wrap gap-1.5">
                      <For each={diagnosis().affectedFiles}>
                        {(filePath) => (
                          <li class="rounded-none border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-xs text-zinc-200">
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
