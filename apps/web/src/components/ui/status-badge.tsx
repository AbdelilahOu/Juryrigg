import type { JSX } from "@solidjs/web";

export type IncidentStatus =
  | "open"
  | "diagnosing"
  | "awaiting_approval"
  | "approved"
  | "rejected"
  | "patched"
  | "dismissed";

export interface IncidentStatusMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
}

export const INCIDENT_STATUS_META: Record<IncidentStatus, IncidentStatusMeta> = {
  open: {
    label: "Open",
    badgeClass: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    dotClass: "bg-amber-400",
  },
  diagnosing: {
    label: "Diagnosing",
    badgeClass: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    dotClass: "bg-sky-400",
  },
  awaiting_approval: {
    label: "Awaiting Approval",
    badgeClass: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    dotClass: "bg-amber-400",
  },
  approved: {
    label: "Approved",
    badgeClass: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400",
  },
  rejected: {
    label: "Rejected",
    badgeClass: "border-rose-500/40 bg-rose-500/10 text-rose-300",
    dotClass: "bg-rose-400",
  },
  patched: {
    label: "Patched",
    badgeClass: "border-emerald-400/50 bg-emerald-500/15 text-emerald-200",
    dotClass: "bg-emerald-400",
  },
  dismissed: {
    label: "Dismissed",
    badgeClass: "border-zinc-700 bg-zinc-900 text-zinc-400",
    dotClass: "bg-zinc-500",
  },
};

export interface StatusBadgeProps {
  status: IncidentStatus;
  class?: string;
}

export function StatusBadge(props: StatusBadgeProps): JSX.Element {
  const meta = () => INCIDENT_STATUS_META[props.status];

  return (
    <span
      data-status={props.status}
      class={`inline-flex items-center gap-1.5 rounded-none border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] tabular-nums ${meta().badgeClass} ${props.class ?? ""}`}
    >
      <span aria-hidden="true" class={`h-1.5 w-1.5 shrink-0 rounded-none ${meta().dotClass}`} />
      <span>{meta().label}</span>
    </span>
  );
}
