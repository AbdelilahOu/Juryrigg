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
    badgeClass: "border-orange-500/30 bg-orange-500/10 text-orange-300",
    dotClass: "bg-orange-400",
  },
  diagnosing: {
    label: "Diagnosing",
    badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-300",
    dotClass: "bg-sky-400",
  },
  awaiting_approval: {
    label: "Awaiting Approval",
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    dotClass: "bg-amber-400",
  },
  approved: {
    label: "Approved",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400",
  },
  rejected: {
    label: "Rejected",
    badgeClass: "border-rose-500/30 bg-rose-500/10 text-rose-300",
    dotClass: "bg-rose-400",
  },
  patched: {
    label: "Patched",
    badgeClass: "border-violet-500/30 bg-violet-500/10 text-violet-300",
    dotClass: "bg-violet-400",
  },
  dismissed: {
    label: "Dismissed",
    badgeClass: "border-neutral-600/40 bg-neutral-800/80 text-neutral-300",
    dotClass: "bg-neutral-400",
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
      class={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-tight tabular-nums ${meta().badgeClass} ${props.class ?? ""}`}
    >
      <span aria-hidden="true" class={`h-1.5 w-1.5 shrink-0 rounded-full ${meta().dotClass}`} />
      <span>{meta().label}</span>
    </span>
  );
}
