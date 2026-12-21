import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";

import {
  Button,
  Card,
  EmptyState,
  StatusBadge,
  Tabs,
  TabsList,
  TabsTab,
  type IncidentStatus,
} from "~/components/ui";

export type IncidentSource = "cloudflare_logpush" | "github_webhook";

export interface IncidentListItem {
  id: string;
  source: IncidentSource;
  status: IncidentStatus;
  title: string;
  errorMessage: string;
  serviceName: string | null;
  githubOwner: string | null;
  githubRepo: string | null;
  patchPrUrl: string | null;
  occurrenceCount: number;
  lastSeenAt: Date | string;
}

export type IncidentStatusFilter =
  | "all"
  | "awaiting_approval"
  | "patched"
  | "diagnosing"
  | "open"
  | "dismissed"
  | "rejected";

export const INCIDENT_FILTER_TABS: readonly { value: IncidentStatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "awaiting_approval", label: "Awaiting Approval" },
  { value: "patched", label: "Patched" },
  { value: "diagnosing", label: "Diagnosing" },
  { value: "open", label: "Open" },
  { value: "dismissed", label: "Dismissed" },
  { value: "rejected", label: "Rejected" },
];

export interface IncidentFeedProps {
  incidents: readonly IncidentListItem[];
  isLoading?: boolean;
  error?: string | null;
  initialFilter?: IncidentStatusFilter;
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

function formatSourceLabel(source: IncidentSource): string {
  return source === "cloudflare_logpush" ? "Cloudflare Logpush" : "GitHub Webhook";
}

function formatTimestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRepoLabel(incident: IncidentListItem): string | null {
  if (incident.githubOwner && incident.githubRepo) {
    return `${incident.githubOwner}/${incident.githubRepo}`;
  }
  return null;
}

export function IncidentFeed(props: IncidentFeedProps): JSX.Element {
  const [activeFilter, setActiveFilter] = createSignal<IncidentStatusFilter>(
    props.initialFilter ?? "all",
  );

  const statusCounts = createMemo(() => {
    const counts: Record<IncidentStatusFilter, number> = {
      all: props.incidents.length,
      awaiting_approval: 0,
      patched: 0,
      diagnosing: 0,
      open: 0,
      dismissed: 0,
      rejected: 0,
    };

    for (const incident of props.incidents) {
      if (incident.status in counts) {
        counts[incident.status as IncidentStatusFilter] += 1;
      }
    }

    return counts;
  });

  const kpiItems = createMemo(() => {
    const counts = statusCounts();
    return [
      {
        id: "total",
        label: "Total",
        value: counts.all,
        caption: "Tracked incidents",
        dotClass: "bg-indigo-400",
        valueClass: "text-neutral-100",
      },
      {
        id: "awaiting_approval",
        label: "Awaiting Approval",
        value: counts.awaiting_approval,
        caption: "Pending human review",
        dotClass: "bg-amber-400",
        valueClass: counts.awaiting_approval > 0 ? "text-amber-300" : "text-neutral-100",
      },
      {
        id: "patched",
        label: "Patched",
        value: counts.patched,
        caption: "Fix PRs opened",
        dotClass: "bg-violet-400",
        valueClass: counts.patched > 0 ? "text-violet-300" : "text-neutral-100",
      },
      {
        id: "dismissed_triaged",
        label: "Dismissed / Triaged",
        value: counts.dismissed + counts.rejected,
        caption: "Closed without PR",
        dotClass: "bg-neutral-400",
        valueClass: "text-neutral-200",
      },
    ] as const;
  });

  const filteredIncidents = createMemo(() => {
    const filter = activeFilter();
    if (filter === "all") {
      return props.incidents;
    }
    return props.incidents.filter((incident) => incident.status === filter);
  });

  return (
    <div class="space-y-5">
      <section aria-label="Incident summary" class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <For each={kpiItems()}>
          {(kpi) => (
            <div
              data-kpi={kpi.id}
              class="rounded-xl border border-neutral-800/90 bg-neutral-900/55 px-4 py-3.5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.03)]"
            >
              <div class="flex items-center gap-2">
                <span aria-hidden="true" class={`h-1.5 w-1.5 rounded-full ${kpi.dotClass}`} />
                <span class="text-[11px] font-medium tracking-tight text-neutral-400">
                  {kpi.label}
                </span>
              </div>
              <div class="mt-2 flex items-baseline justify-between gap-2">
                <span
                  class={`font-mono text-2xl font-semibold tracking-tight tabular-nums ${kpi.valueClass}`}
                >
                  {kpi.value}
                </span>
                <span class="truncate text-[11px] text-neutral-500">{kpi.caption}</span>
              </div>
            </div>
          )}
        </For>
      </section>

      <Tabs
        value={activeFilter()}
        onValueChange={(next) => {
          if (next) {
            setActiveFilter(next as IncidentStatusFilter);
          }
        }}
      >
        <TabsList aria-label="Filter incidents by status">
          <For each={INCIDENT_FILTER_TABS}>
            {(tab) => {
              const isSelected = () => activeFilter() === tab.value;
              const count = () => statusCounts()[tab.value];
              return (
                <TabsTab value={tab.value}>
                  <span>{tab.label}</span>
                  <span
                    class={`rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      isSelected()
                        ? "bg-indigo-500/25 text-indigo-200"
                        : "bg-neutral-800/90 text-neutral-400"
                    }`}
                  >
                    {count()}
                  </span>
                </TabsTab>
              );
            }}
          </For>
        </TabsList>
      </Tabs>

      <Card>
        <Show when={props.error}>
          {(message) => (
            <p
              role="alert"
              class="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
            >
              {message()}
            </p>
          )}
        </Show>

        <Show
          when={!props.isLoading}
          fallback={
            <p role="status" class="py-10 text-center text-sm text-neutral-400">
              Loading incidents...
            </p>
          }
        >
          <Show
            when={filteredIncidents().length > 0}
            fallback={
              <Show
                when={props.incidents.length === 0}
                fallback={
                  <EmptyState
                    title="No incidents match this filter"
                    description="Try switching to another status tab or reset to view all tracked incidents."
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setActiveFilter("all");
                        }}
                      >
                        Show all incidents
                      </Button>
                    }
                  />
                }
              >
                <EmptyState
                  title="No incidents recorded yet"
                  description="Connect a project and point your GitHub or Cloudflare webhooks at Juryrigg. Incoming runtime exceptions and failing PRs will appear here automatically."
                  action={
                    <Button href="/dashboard/services" variant="primary" size="sm">
                      Connect your first project
                    </Button>
                  }
                />
              </Show>
            }
          >
            <ul class="divide-y divide-neutral-800/80">
              <For each={filteredIncidents()}>
                {(incident) => {
                  const repoLabel = () => formatRepoLabel(incident);
                  const safePrUrl = () =>
                    incident.status === "patched" && isSafeHttpUrl(incident.patchPrUrl)
                      ? incident.patchPrUrl
                      : null;

                  return (
                    <li class="group -mx-2 flex flex-col gap-3 rounded-lg px-2 py-4 transition-colors first:pt-2 last:pb-2 hover:bg-white/[0.02] sm:flex-row sm:items-start sm:justify-between">
                      <div class="min-w-0 flex-1 space-y-2">
                        <div class="flex flex-wrap items-center gap-2">
                          <StatusBadge status={incident.status} />
                          <Show when={incident.serviceName}>
                            {(service) => (
                              <span class="rounded-md border border-neutral-800 bg-neutral-950/90 px-2 py-0.5 font-mono text-[11px] text-neutral-200">
                                {service()}
                              </span>
                            )}
                          </Show>
                          <Show when={repoLabel()}>
                            {(repo) => (
                              <span class="font-mono text-[11px] text-neutral-400">{repo()}</span>
                            )}
                          </Show>
                        </div>

                        <div class="space-y-1">
                          <a
                            href={`/dashboard/incidents/${encodeURIComponent(incident.id)}`}
                            class="block text-sm font-semibold tracking-tight text-neutral-100 transition-colors hover:text-indigo-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
                          >
                            {incident.title}
                          </a>
                          <p class="line-clamp-2 font-mono text-xs leading-relaxed text-neutral-400">
                            {incident.errorMessage}
                          </p>
                        </div>

                        <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-neutral-500">
                          <span class="rounded border border-neutral-800/80 bg-neutral-950/70 px-1.5 py-0.5 text-neutral-400">
                            {formatSourceLabel(incident.source)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span class="font-mono tabular-nums text-neutral-400">
                            {incident.occurrenceCount}{" "}
                            {incident.occurrenceCount === 1 ? "occurrence" : "occurrences"}
                          </span>
                          <Show when={formatTimestamp(incident.lastSeenAt)}>
                            {(timestamp) => (
                              <>
                                <span aria-hidden="true">·</span>
                                <span class="tabular-nums">Last seen {timestamp()}</span>
                              </>
                            )}
                          </Show>
                        </div>
                      </div>

                      <div class="flex shrink-0 items-center gap-2 sm:pt-0.5">
                        <Show when={safePrUrl()}>
                          {(prUrl) => (
                            <Button
                              href={prUrl()}
                              target="_blank"
                              rel="noopener noreferrer"
                              variant="violet"
                              size="sm"
                            >
                              View PR
                            </Button>
                          )}
                        </Show>
                        <Button
                          href={`/dashboard/incidents/${encodeURIComponent(incident.id)}`}
                          variant="secondary"
                          size="sm"
                        >
                          Inspect
                        </Button>
                      </div>
                    </li>
                  );
                }}
              </For>
            </ul>
          </Show>
        </Show>
      </Card>
    </div>
  );
}
