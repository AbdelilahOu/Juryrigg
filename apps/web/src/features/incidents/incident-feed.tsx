import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";

import { Card, EmptyState, StatusBadge, type IncidentStatus } from "~/components/ui";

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

  const filteredIncidents = createMemo(() => {
    const filter = activeFilter();
    if (filter === "all") {
      return props.incidents;
    }
    return props.incidents.filter((incident) => incident.status === filter);
  });

  return (
    <div class="space-y-4">
      <div
        role="tablist"
        aria-label="Filter incidents by status"
        class="flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        <For each={INCIDENT_FILTER_TABS}>
          {(tab) => {
            const isSelected = () => activeFilter() === tab.value;
            const count = () => statusCounts()[tab.value];
            return (
              <button
                type="button"
                role="tab"
                aria-selected={isSelected() ? "true" : "false"}
                onClick={() => setActiveFilter(tab.value)}
                class={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 ${
                  isSelected()
                    ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                    : "border-neutral-800 bg-neutral-900/70 text-neutral-400 hover:border-neutral-700 hover:text-neutral-200"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  class={`rounded-full px-1.5 py-0.5 text-[10px] ${
                    isSelected()
                      ? "bg-indigo-500/25 text-indigo-200"
                      : "bg-neutral-800 text-neutral-400"
                  }`}
                >
                  {count()}
                </span>
              </button>
            );
          }}
        </For>
      </div>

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
              <EmptyState
                title={
                  props.incidents.length === 0
                    ? "No incidents recorded yet"
                    : "No incidents match this filter"
                }
                description={
                  props.incidents.length === 0
                    ? "Incoming Cloudflare Logpush exceptions and failing GitHub webhook events will appear here."
                    : "Try switching to another status tab to inspect other incidents."
                }
              />
            }
          >
            <ul class="divide-y divide-neutral-800">
              <For each={filteredIncidents()}>
                {(incident) => {
                  const repoLabel = () => formatRepoLabel(incident);
                  const safePrUrl = () =>
                    incident.status === "patched" && isSafeHttpUrl(incident.patchPrUrl)
                      ? incident.patchPrUrl
                      : null;

                  return (
                    <li class="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
                      <div class="min-w-0 flex-1 space-y-1.5">
                        <div class="flex flex-wrap items-center gap-2">
                          <StatusBadge status={incident.status} />
                          <Show when={incident.serviceName}>
                            {(service) => (
                              <span class="rounded border border-neutral-800 bg-neutral-950 px-2 py-0.5 font-mono text-xs text-neutral-200">
                                {service()}
                              </span>
                            )}
                          </Show>
                          <Show when={repoLabel()}>
                            {(repo) => (
                              <span class="font-mono text-xs text-neutral-400">{repo()}</span>
                            )}
                          </Show>
                        </div>

                        <div>
                          <a
                            href={`/dashboard/incidents/${encodeURIComponent(incident.id)}`}
                            class="text-sm font-semibold text-neutral-100 transition-colors hover:text-indigo-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
                          >
                            {incident.title}
                          </a>
                          <p class="mt-0.5 line-clamp-2 font-mono text-xs text-neutral-400">
                            {incident.errorMessage}
                          </p>
                        </div>

                        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
                          <span>{formatSourceLabel(incident.source)}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {incident.occurrenceCount}{" "}
                            {incident.occurrenceCount === 1 ? "occurrence" : "occurrences"}
                          </span>
                          <Show when={formatTimestamp(incident.lastSeenAt)}>
                            {(timestamp) => (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Last seen {timestamp()}</span>
                              </>
                            )}
                          </Show>
                        </div>
                      </div>

                      <div class="flex shrink-0 items-center gap-2">
                        <Show when={safePrUrl()}>
                          {(prUrl) => (
                            <a
                              href={prUrl()}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="rounded-lg border border-violet-500/35 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-300 transition-colors hover:bg-violet-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
                            >
                              View PR
                            </a>
                          )}
                        </Show>
                        <a
                          href={`/dashboard/incidents/${encodeURIComponent(incident.id)}`}
                          class="rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
                        >
                          Inspect
                        </a>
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
