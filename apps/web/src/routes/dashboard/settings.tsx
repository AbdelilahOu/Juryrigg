import { Title } from "@solidjs/meta";
import type { JSX } from "@solidjs/web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query";
import { Show } from "solid-js";

import { DashboardShell } from "~/components/app-shell";
import { Card } from "~/components/ui";
import { PoliciesForm } from "~/features/policies";
import { orpc } from "~/utils/orpc";

export default function DashboardSettingsRoute(): JSX.Element {
  const queryClient = useQueryClient();

  const policyQuery = useQuery(() => orpc.policies.get.queryOptions());

  const updateMutation = useMutation(() =>
    orpc.policies.update.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({
          queryKey: orpc.policies.get.queryKey(),
        }),
    }),
  );

  return (
    <>
      <Title>Settings · Juryrigg</Title>
      <DashboardShell
        currentPath="/dashboard/settings"
        title="Settings & Policies"
        subtitle="Configure approval notifications, Clef 2 triage sensitivity, and Artifacts read guardrails."
      >
        <Show
          when={!policyQuery.isPending}
          fallback={
            <Card class="rounded-none border-[#27272a] bg-[#111113] shadow-none">
              <p role="status" class="py-10 text-center text-xs text-[#a1a1aa]">
                Loading policy settings...
              </p>
            </Card>
          }
        >
          <Show
            when={!policyQuery.isError}
            fallback={
              <Card class="rounded-none border-[#27272a] bg-[#111113] shadow-none">
                <p
                  role="alert"
                  class="rounded-none border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-300"
                >
                  {policyQuery.error?.message ?? "Failed to load policy settings."}
                </p>
              </Card>
            }
          >
            <PoliciesForm
              initialValues={{
                approvalEmail: policyQuery.data.approvalEmail ?? "",
                emailNotificationsEnabled: policyQuery.data.emailNotificationsEnabled,
                patchableThreshold: policyQuery.data.patchableThreshold,
                maxFilesPerIncident: policyQuery.data.maxFilesPerIncident,
              }}
              isSaving={updateMutation.isPending}
              onSubmit={async (values) => {
                await updateMutation.mutate({
                  approvalEmail: values.approvalEmail.trim() || null,
                  emailNotificationsEnabled: values.emailNotificationsEnabled,
                  patchableThreshold: values.patchableThreshold,
                  maxFilesPerIncident: values.maxFilesPerIncident,
                });
              }}
            />
          </Show>
        </Show>
      </DashboardShell>
    </>
  );
}
