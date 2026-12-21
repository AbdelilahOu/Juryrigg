import { Title } from "@solidjs/meta";
import type { JSX } from "@solidjs/web";
import { useQuery } from "@tanstack/solid-query";

import { DashboardShell } from "~/components/app-shell";
import { IncidentFeed } from "~/features/incidents";
import { orpc } from "~/utils/orpc";

export default function DashboardIncidentsRoute(): JSX.Element {
  const incidentsQuery = useQuery(() => orpc.incidents.list.queryOptions());

  return (
    <>
      <Title>Incidents · Juryrigg</Title>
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
    </>
  );
}
