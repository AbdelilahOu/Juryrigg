import type { JSX } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { z } from "zod";

import { Card, EmptyState } from "~/components/ui";

export interface ServiceMappingItem {
  id: string;
  serviceName: string;
  githubOwner: string;
  githubRepo: string;
  defaultBranch: string;
  enabled: boolean;
}

export interface CreateServiceMappingValues {
  serviceName: string;
  githubOwner: string;
  githubRepo: string;
  defaultBranch: string;
}

export interface ServiceMappingsPanelProps {
  mappings: ServiceMappingItem[];
  isLoading?: boolean;
  error?: string | null;
  onCreate: (values: CreateServiceMappingValues) => Promise<void> | void;
  onToggleEnabled: (id: string, enabled: boolean) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
}

const createMappingFormSchema = z.object({
  serviceName: z.string().trim().min(1, "Service name is required").max(200),
  githubOwner: z.string().trim().min(1, "GitHub owner is required").max(100),
  githubRepo: z.string().trim().min(1, "GitHub repository is required").max(100),
  defaultBranch: z.string().trim().min(1, "Default branch is required").max(100),
});

export function ServiceMappingsPanel(props: ServiceMappingsPanelProps): JSX.Element {
  const [serviceName, setServiceName] = createSignal("");
  const [githubOwner, setGithubOwner] = createSignal("");
  const [githubRepo, setGithubRepo] = createSignal("");
  const [defaultBranch, setDefaultBranch] = createSignal("main");
  const [formError, setFormError] = createSignal<string | null>(null);
  const [actionError, setActionError] = createSignal<string | null>(null);
  const [isCreating, setIsCreating] = createSignal(false);
  const [pendingToggleId, setPendingToggleId] = createSignal<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = createSignal<string | null>(null);

  const handleSubmit = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    setFormError(null);
    setActionError(null);

    const parsed = createMappingFormSchema.safeParse({
      serviceName: serviceName(),
      githubOwner: githubOwner(),
      githubRepo: githubRepo(),
      defaultBranch: defaultBranch(),
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Please check the mapping fields.");
      return;
    }

    setIsCreating(true);
    try {
      await props.onCreate(parsed.data);
      setServiceName("");
      setGithubOwner("");
      setGithubRepo("");
      setDefaultBranch("main");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Failed to create service mapping.");
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggle = async (mapping: ServiceMappingItem) => {
    setActionError(null);
    setPendingToggleId(mapping.id);
    try {
      await props.onToggleEnabled(mapping.id, !mapping.enabled);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to update service mapping.");
    } finally {
      setPendingToggleId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setActionError(null);
    setPendingDeleteId(id);
    try {
      await props.onDelete(id);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to delete service mapping.");
    } finally {
      setPendingDeleteId(null);
    }
  };

  return (
    <div class="space-y-6">
      <Card
        title="Add Service Mapping"
        description="Map a Cloudflare Worker or Pages service to the GitHub repository Juryrigg should inspect and patch."
      >
        <form onSubmit={handleSubmit} novalidate class="space-y-4">
          <div class="grid gap-4 sm:grid-cols-2">
            <div class="space-y-1.5">
              <label for="service-name" class="block text-sm font-medium text-neutral-200">
                Service Name
              </label>
              <input
                id="service-name"
                name="serviceName"
                type="text"
                placeholder="api-worker"
                value={serviceName()}
                onInput={(event) => setServiceName(event.currentTarget.value)}
                class="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div class="space-y-1.5">
              <label for="github-owner" class="block text-sm font-medium text-neutral-200">
                GitHub Owner
              </label>
              <input
                id="github-owner"
                name="githubOwner"
                type="text"
                placeholder="acme-org"
                value={githubOwner()}
                onInput={(event) => setGithubOwner(event.currentTarget.value)}
                class="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div class="space-y-1.5">
              <label for="github-repo" class="block text-sm font-medium text-neutral-200">
                GitHub Repo
              </label>
              <input
                id="github-repo"
                name="githubRepo"
                type="text"
                placeholder="api-service"
                value={githubRepo()}
                onInput={(event) => setGithubRepo(event.currentTarget.value)}
                class="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div class="space-y-1.5">
              <label for="default-branch" class="block text-sm font-medium text-neutral-200">
                Default Branch
              </label>
              <input
                id="default-branch"
                name="defaultBranch"
                type="text"
                placeholder="main"
                value={defaultBranch()}
                onInput={(event) => setDefaultBranch(event.currentTarget.value)}
                class="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <Show when={formError()}>
            {(message) => (
              <p
                role="alert"
                class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
              >
                {message()}
              </p>
            )}
          </Show>

          <div class="flex justify-end">
            <button
              type="submit"
              disabled={isCreating()}
              class="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isCreating() ? "Adding..." : "Add Mapping"}
            </button>
          </div>
        </form>
      </Card>

      <Card
        title="Configured Services"
        description="Active mappings route incoming Cloudflare telemetry to the linked repository."
      >
        <Show when={props.error || actionError()}>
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
            <p role="status" class="py-8 text-center text-sm text-neutral-400">
              Loading service mappings...
            </p>
          }
        >
          <Show
            when={props.mappings.length > 0}
            fallback={
              <EmptyState
                title="No service mappings yet"
                description="Add your first Cloudflare Worker or Pages service above to enable automated diagnosis and patch proposals."
              />
            }
          >
            <ul class="divide-y divide-neutral-800">
              <For each={props.mappings}>
                {(mapping) => {
                  const isToggling = () => pendingToggleId() === mapping.id;
                  const isDeleting = () => pendingDeleteId() === mapping.id;
                  const isBusy = () => isToggling() || isDeleting();

                  return (
                    <li class="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0 space-y-1">
                        <div class="flex flex-wrap items-center gap-2">
                          <span class="font-medium text-neutral-100">{mapping.serviceName}</span>
                          <span
                            class={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${
                              mapping.enabled
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                : "border-neutral-700 bg-neutral-800 text-neutral-400"
                            }`}
                          >
                            {mapping.enabled ? "Enabled" : "Disabled"}
                          </span>
                        </div>
                        <div class="flex flex-wrap items-center gap-2 text-sm text-neutral-400">
                          <span class="font-mono text-neutral-300">
                            {mapping.githubOwner}/{mapping.githubRepo}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span class="rounded border border-neutral-800 bg-neutral-950 px-1.5 py-0.5 font-mono text-xs text-neutral-300">
                            {mapping.defaultBranch}
                          </span>
                        </div>
                      </div>

                      <div class="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={mapping.enabled ? "true" : "false"}
                          aria-label={`Toggle ${mapping.serviceName}`}
                          disabled={isBusy()}
                          onClick={() => handleToggle(mapping)}
                          class={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 ${
                            mapping.enabled
                              ? "border-neutral-700 bg-neutral-900 text-neutral-200 hover:bg-neutral-800"
                              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                          }`}
                        >
                          {mapping.enabled ? "Disable" : "Enable"}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${mapping.serviceName}`}
                          disabled={isBusy()}
                          onClick={() => handleDelete(mapping.id)}
                          class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isDeleting() ? "Deleting..." : "Delete"}
                        </button>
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
