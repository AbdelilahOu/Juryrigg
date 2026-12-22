import { Title } from "@solidjs/meta";
import type { JSX } from "@solidjs/web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";

import { DashboardShell } from "~/components/app-shell";
import { ServiceMappingsPanel } from "~/features/service-mappings";
import { orpc } from "~/utils/orpc";

export default function DashboardServicesRoute(): JSX.Element {
  const queryClient = useQueryClient();

  const mappingsQuery = useQuery(() => orpc.serviceMappings.list.queryOptions());
  const githubReposQuery = useQuery(() => orpc.serviceMappings.listGitHubRepos.queryOptions());

  const invalidateMappings = () =>
    queryClient.invalidateQueries({
      queryKey: orpc.serviceMappings.list.queryKey(),
    });

  const createMutation = useMutation(() =>
    orpc.serviceMappings.create.mutationOptions({
      onSuccess: invalidateMappings,
    }),
  );

  const updateMutation = useMutation(() =>
    orpc.serviceMappings.update.mutationOptions({
      onSuccess: invalidateMappings,
    }),
  );

  const deleteMutation = useMutation(() =>
    orpc.serviceMappings.delete.mutationOptions({
      onSuccess: invalidateMappings,
    }),
  );

  return (
    <>
      <Title>Projects · Juryrigg</Title>
      <DashboardShell
        currentPath="/dashboard/services"
        title="Projects"
        subtitle="Search and connect your GitHub repositories or link Cloudflare Workers services."
      >
        <ServiceMappingsPanel
          mappings={mappingsQuery.isPending || mappingsQuery.isError ? [] : mappingsQuery.data}
          isLoading={mappingsQuery.isPending}
          error={
            mappingsQuery.isError
              ? (mappingsQuery.error?.message ?? "Failed to load service mappings.")
              : null
          }
          githubRepos={
            githubReposQuery.isPending || githubReposQuery.isError
              ? []
              : githubReposQuery.data.repositories
          }
          isGitHubConfigured={
            githubReposQuery.isPending || githubReposQuery.isError
              ? true
              : githubReposQuery.data.configured
          }
          isLoadingGitHubRepos={githubReposQuery.isPending}
          githubReposError={
            githubReposQuery.isError
              ? (githubReposQuery.error?.message ?? "Failed to load GitHub repositories.")
              : null
          }
          onRefreshGitHubRepos={async () => {
            await githubReposQuery.refetch();
          }}
          onCreate={async (values) => {
            await createMutation.mutate(values);
          }}
          onToggleEnabled={async (id, enabled) => {
            await updateMutation.mutate({ id, enabled });
          }}
          onDelete={async (id) => {
            await deleteMutation.mutate({ id });
          }}
        />
      </DashboardShell>
    </>
  );
}
