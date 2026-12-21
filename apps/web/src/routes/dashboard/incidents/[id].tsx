import { Title } from "@solidjs/meta";
import { useParams } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { Show } from "solid-js";

import { DashboardShell } from "~/components/app-shell";
import { Card } from "~/components/ui";
import { IncidentDetail } from "~/features/incidents";
import { orpc } from "~/utils/orpc";

export default function IncidentDetailRoute(): JSX.Element {
  const params = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const detailQuery = useQuery(() =>
    orpc.incidents.getWithDiagnoses.queryOptions({
      input: { id: params.id },
    }),
  );

  const dismissMutation = useMutation(() =>
    orpc.incidents.dismiss.mutationOptions({
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: orpc.incidents.getWithDiagnoses.queryKey({ input: { id: params.id } }),
          }),
          queryClient.invalidateQueries({
            queryKey: orpc.incidents.list.queryKey(),
          }),
        ]);
      },
    }),
  );

  return (
    <>
      <Title>Incident Detail · Juryrigg</Title>
      <DashboardShell
        currentPath={`/dashboard/incidents/${params.id}`}
        title="Incident Detail"
        subtitle="Inspect workflow progress, AI diagnosis, Artifacts usage, and proposed patches."
      >
        <Show
          when={!detailQuery.isPending}
          fallback={
            <Card class="rounded-none border-[#27272a] bg-[#111113] shadow-none">
              <p role="status" class="py-10 text-center text-xs text-[#a1a1aa]">
                Loading incident details...
              </p>
            </Card>
          }
        >
          <Show
            when={!detailQuery.isError}
            fallback={
              <Card class="rounded-none border-[#27272a] bg-[#111113] shadow-none">
                <p
                  role="alert"
                  class="rounded-none border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-300"
                >
                  {detailQuery.error?.message ?? "Failed to load incident."}
                </p>
              </Card>
            }
          >
            <IncidentDetail
              incident={detailQuery.data.incident}
              diagnoses={detailQuery.data.diagnoses}
              isDismissing={dismissMutation.isPending}
              onDismiss={async () => {
                await dismissMutation.mutate({ id: params.id });
              }}
            />
          </Show>
        </Show>
      </DashboardShell>
    </>
  );
}
