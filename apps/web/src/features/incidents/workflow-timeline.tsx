import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";

import type { IncidentStatus } from "~/components/ui";

export type TimelineStepState = "completed" | "current" | "pending" | "failed" | "skipped";

export interface TimelineDiagnosisSummary {
  isCodeBug: boolean;
  confidence: "low" | "medium" | "high";
  filesReadCount: number;
  unifiedDiff: string | null;
}

export interface WorkflowTimelineProps {
  status: IncidentStatus;
  diagnoses?: readonly TimelineDiagnosisSummary[];
  patchPrUrl?: string | null;
  class?: string;
}

export interface TimelineStep {
  id: string;
  label: string;
  detail: string;
  state: TimelineStepState;
}

export function deriveWorkflowSteps(
  status: IncidentStatus,
  diagnoses: readonly TimelineDiagnosisSummary[] = [],
  patchPrUrl?: string | null,
): TimelineStep[] {
  const latestDiagnosis = diagnoses[0];
  const hasDiagnosis = Boolean(latestDiagnosis);
  const filesReadCount = latestDiagnosis?.filesReadCount ?? 0;
  const hasPatchPr = Boolean(patchPrUrl);

  const artifactsDetail =
    filesReadCount > 0
      ? `${filesReadCount} ${filesReadCount === 1 ? "file" : "files"} read`
      : hasDiagnosis
        ? "0 files read"
        : "Pending repo inspection";

  const diagnosisDetail = latestDiagnosis
    ? latestDiagnosis.isCodeBug
      ? `${latestDiagnosis.confidence} confidence bug`
      : "Not a code bug"
    : "Two-pass AI analysis";

  if (status === "open") {
    return [
      { id: "ingested", label: "Ingested", detail: "Alert deduplicated", state: "completed" },
      { id: "triage", label: "Clef 2 Triage", detail: "Classifying alert", state: "current" },
      { id: "artifacts", label: "Artifacts Read", detail: artifactsDetail, state: "pending" },
      { id: "diagnosis", label: "AI Diagnosis", detail: diagnosisDetail, state: "pending" },
      { id: "approval", label: "Email Approval", detail: "Human-in-the-loop", state: "pending" },
      { id: "patch_pr", label: "Patch PR", detail: "Awaiting approval", state: "pending" },
    ];
  }

  if (status === "diagnosing") {
    return [
      { id: "ingested", label: "Ingested", detail: "Alert deduplicated", state: "completed" },
      { id: "triage", label: "Clef 2 Triage", detail: "Code bug candidate", state: "completed" },
      {
        id: "artifacts",
        label: "Artifacts Read",
        detail: artifactsDetail,
        state: hasDiagnosis || filesReadCount > 0 ? "completed" : "current",
      },
      {
        id: "diagnosis",
        label: "AI Diagnosis",
        detail: diagnosisDetail,
        state: hasDiagnosis || filesReadCount > 0 ? "current" : "pending",
      },
      { id: "approval", label: "Email Approval", detail: "Human-in-the-loop", state: "pending" },
      { id: "patch_pr", label: "Patch PR", detail: "Awaiting approval", state: "pending" },
    ];
  }

  if (status === "awaiting_approval") {
    return [
      { id: "ingested", label: "Ingested", detail: "Alert deduplicated", state: "completed" },
      { id: "triage", label: "Clef 2 Triage", detail: "Code bug candidate", state: "completed" },
      { id: "artifacts", label: "Artifacts Read", detail: artifactsDetail, state: "completed" },
      { id: "diagnosis", label: "AI Diagnosis", detail: diagnosisDetail, state: "completed" },
      { id: "approval", label: "Email Approval", detail: "Waiting for decision", state: "current" },
      { id: "patch_pr", label: "Patch PR", detail: "Awaiting approval", state: "pending" },
    ];
  }

  if (status === "approved") {
    return [
      { id: "ingested", label: "Ingested", detail: "Alert deduplicated", state: "completed" },
      { id: "triage", label: "Clef 2 Triage", detail: "Code bug candidate", state: "completed" },
      { id: "artifacts", label: "Artifacts Read", detail: artifactsDetail, state: "completed" },
      { id: "diagnosis", label: "AI Diagnosis", detail: diagnosisDetail, state: "completed" },
      { id: "approval", label: "Email Approval", detail: "Approved by human", state: "completed" },
      {
        id: "patch_pr",
        label: "Patch PR",
        detail: hasPatchPr ? "PR opened" : "Applying patch & opening PR",
        state: hasPatchPr ? "completed" : "current",
      },
    ];
  }

  if (status === "patched") {
    return [
      { id: "ingested", label: "Ingested", detail: "Alert deduplicated", state: "completed" },
      { id: "triage", label: "Clef 2 Triage", detail: "Code bug candidate", state: "completed" },
      { id: "artifacts", label: "Artifacts Read", detail: artifactsDetail, state: "completed" },
      { id: "diagnosis", label: "AI Diagnosis", detail: diagnosisDetail, state: "completed" },
      { id: "approval", label: "Email Approval", detail: "Approved by human", state: "completed" },
      {
        id: "patch_pr",
        label: "Patch PR",
        detail: hasPatchPr ? "PR opened" : "Patch pushed",
        state: "completed",
      },
    ];
  }

  if (status === "rejected") {
    return [
      { id: "ingested", label: "Ingested", detail: "Alert deduplicated", state: "completed" },
      { id: "triage", label: "Clef 2 Triage", detail: "Code bug candidate", state: "completed" },
      { id: "artifacts", label: "Artifacts Read", detail: artifactsDetail, state: "completed" },
      { id: "diagnosis", label: "AI Diagnosis", detail: diagnosisDetail, state: "completed" },
      { id: "approval", label: "Email Approval", detail: "Rejected by reviewer", state: "failed" },
      { id: "patch_pr", label: "Patch PR", detail: "Skipped", state: "skipped" },
    ];
  }

  // dismissed
  return [
    { id: "ingested", label: "Ingested", detail: "Alert deduplicated", state: "completed" },
    {
      id: "triage",
      label: "Clef 2 Triage",
      detail: hasDiagnosis ? "Completed" : "Dismissed",
      state: hasDiagnosis ? "completed" : "skipped",
    },
    {
      id: "artifacts",
      label: "Artifacts Read",
      detail: hasDiagnosis ? artifactsDetail : "Skipped",
      state: hasDiagnosis && filesReadCount > 0 ? "completed" : "skipped",
    },
    {
      id: "diagnosis",
      label: "AI Diagnosis",
      detail: hasDiagnosis ? diagnosisDetail : "Skipped",
      state: hasDiagnosis ? "completed" : "skipped",
    },
    { id: "approval", label: "Email Approval", detail: "Dismissed", state: "skipped" },
    { id: "patch_pr", label: "Patch PR", detail: "Skipped", state: "skipped" },
  ];
}

const STATE_STYLES: Record<
  TimelineStepState,
  { badge: string; dot: string; label: string; connector: string }
> = {
  completed: {
    badge: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    dot: "bg-emerald-400",
    label: "text-neutral-100",
    connector: "bg-emerald-500/40",
  },
  current: {
    badge: "border-indigo-500/50 bg-indigo-500/15 text-indigo-300 ring-2 ring-indigo-500/20",
    dot: "bg-indigo-400",
    label: "text-indigo-200",
    connector: "bg-neutral-800",
  },
  pending: {
    badge: "border-neutral-800 bg-neutral-900 text-neutral-500",
    dot: "bg-neutral-600",
    label: "text-neutral-400",
    connector: "bg-neutral-800",
  },
  failed: {
    badge: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    dot: "bg-rose-400",
    label: "text-rose-200",
    connector: "bg-neutral-800",
  },
  skipped: {
    badge: "border-neutral-800 bg-neutral-950 text-neutral-500",
    dot: "bg-neutral-700",
    label: "text-neutral-500",
    connector: "bg-neutral-800",
  },
};

function stepSymbol(state: TimelineStepState, index: number): string {
  if (state === "completed") return "✓";
  if (state === "failed") return "✕";
  if (state === "skipped") return "–";
  return String(index + 1);
}

export function WorkflowTimeline(props: WorkflowTimelineProps): JSX.Element {
  const steps = createMemo(() =>
    deriveWorkflowSteps(props.status, props.diagnoses ?? [], props.patchPrUrl),
  );

  return (
    <ol
      aria-label="Incident workflow timeline"
      class={`grid gap-3 sm:grid-cols-2 lg:grid-cols-6 ${props.class ?? ""}`}
    >
      <For each={steps()}>
        {(step, index) => {
          const styles = () => STATE_STYLES[step.state];
          return (
            <li
              data-stage={step.id}
              data-state={step.state}
              aria-current={step.state === "current" ? "step" : undefined}
              class="relative flex items-start gap-3 rounded-lg border border-neutral-800/80 bg-neutral-950/60 p-3 lg:flex-col lg:gap-2"
            >
              <div class="flex w-full items-center gap-2">
                <span
                  aria-hidden="true"
                  class={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${styles().badge}`}
                >
                  {stepSymbol(step.state, index())}
                </span>
                <Show when={index() < steps().length - 1}>
                  <span
                    aria-hidden="true"
                    class={`hidden h-0.5 flex-1 rounded lg:block ${styles().connector}`}
                  />
                </Show>
              </div>
              <div class="min-w-0 space-y-0.5">
                <p class={`text-xs font-semibold tracking-tight ${styles().label}`}>{step.label}</p>
                <p class="text-[11px] text-neutral-400">{step.detail}</p>
              </div>
            </li>
          );
        }}
      </For>
    </ol>
  );
}
