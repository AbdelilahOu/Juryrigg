import type { RouteSectionProps } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { useQuery } from "@tanstack/solid-query";
import { Show } from "solid-js";

import { DashboardShell } from "~/components/app-shell";
import { IncidentFeed } from "~/features/incidents";
import { orpc } from "~/utils/orpc";

export default function DashboardRoute(props: RouteSectionProps): JSX.Element {
  const isIndex = () => props.location.pathname.replace(/\/+$/, "") === "/dashboard";

  return (
    <Show when={isIndex()} fallback={props.children}>
      <DashboardIncidentsView />
    </Show>
  );
}

function DashboardIncidentsView(): JSX.Element {
  const incidentsQuery = useQuery(() => orpc.incidents.list.queryOptions());

  return (
    <DashboardShell
      currentPath="/dashboard"
      title="Incidents"
      subtitle="Live Cloudflare Logpush and GitHub webhook incidents tracked by Juryrigg."
    >
      <IncidentFeed
        incidents={incidentsQuery.isPending || incidentsQuery.isError ? [] : incidentsQuery.data}
        isLoading={incidentsQuery.isPending}
        error={
          incidentsQuery.isError
            ? (incidentsQuery.error?.message ?? "Failed to load incidents.")
            : null
        }
      />
    </DashboardShell>
  );
}
