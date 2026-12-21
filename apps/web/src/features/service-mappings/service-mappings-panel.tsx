import type { JSX } from "@solidjs/web";
import { createSignal, For, onCleanup, Show } from "solid-js";
import { z } from "zod";

import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  Switch,
} from "~/components/ui";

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

const FALLBACK_ORIGIN = "https://juryrigg.ar7al.dev";

function resolveWebhookOrigin(): string {
  if (typeof window !== "undefined") {
    const origin = window.location?.origin;
    if (origin && (origin.startsWith("https://") || origin.startsWith("http://"))) {
      return origin.replace(/\/+$/, "");
    }
  }
  return FALLBACK_ORIGIN;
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
  const [copiedKey, setCopiedKey] = createSignal<string | null>(null);

  let copyTimeout: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    if (copyTimeout !== undefined) {
      clearTimeout(copyTimeout);
    }
  });

  const webhookEndpoints = () => {
    const origin = resolveWebhookOrigin();
    return [
      {
        key: "github",
        label: "GitHub Webhook",
        url: `${origin}/webhooks/github`,
        description: "Add in GitHub repo Settings → Webhooks for failing PRs and check runs.",
      },
      {
        key: "cloudflare",
        label: "Cloudflare Webhook",
        url: `${origin}/webhooks/cloudflare`,
        description: "Target for Cloudflare Logpush and Workers runtime exception alerts.",
      },
    ] as const;
  };

  const handleCopyEndpoint = async (key: string, url: string) => {
    try {
      await navigator.clipboard?.writeText(url);
      setCopiedKey(key);
      if (copyTimeout !== undefined) {
        clearTimeout(copyTimeout);
      }
      copyTimeout = setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts; ignore silently
    }
  };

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
      setFormError(parsed.error.issues[0]?.message ?? "Please check the project fields.");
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
      setFormError(error instanceof Error ? error.message : "Failed to connect project.");
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggle = async (mapping: ServiceMappingItem, nextEnabled: boolean) => {
    setActionError(null);
    setPendingToggleId(mapping.id);
    try {
      await props.onToggleEnabled(mapping.id, nextEnabled);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to update project status.");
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
      setActionError(error instanceof Error ? error.message : "Failed to disconnect project.");
    } finally {
      setPendingDeleteId(null);
    }
  };

  return (
    <div class="space-y-6">
      <div class="rounded-xl border border-indigo-500/20 bg-indigo-500/[0.06] px-5 py-4 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.03)]">
        <div class="flex items-start gap-3">
          <span
            aria-hidden="true"
            class="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-400 ring-4 ring-indigo-500/15"
          />
          <div class="space-y-1">
            <h3 class="text-xs font-semibold tracking-tight text-indigo-200">
              Why link your projects?
            </h3>
            <p class="text-xs leading-relaxed text-neutral-300">
              Incoming alerts only include a Cloudflare Worker name or repository slug. Connecting a
              project tells Juryrigg which GitHub repository to inspect via read-only Cloudflare
              Artifacts and which protected default branch to target when opening a human-approved
              fix PR—Juryrigg never pushes directly to your default branch.
            </p>
          </div>
        </div>
      </div>

      <Card
        title="Webhook Endpoints"
        description="Point your GitHub repository webhooks or Cloudflare Logpush alerts at these endpoints to stream errors into Juryrigg."
      >
        <div class="space-y-3">
          <For each={webhookEndpoints()}>
            {(endpoint) => {
              const isCopied = () => copiedKey() === endpoint.key;
              return (
                <div class="flex flex-col gap-2.5 rounded-lg border border-neutral-800/90 bg-neutral-950/75 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div class="min-w-0 space-y-1">
                    <div class="flex items-center gap-2">
                      <span class="text-xs font-semibold tracking-tight text-neutral-100">
                        {endpoint.label}
                      </span>
                      <span class="rounded border border-neutral-800 bg-neutral-900 px-1.5 py-0.5 font-mono text-[10px] text-neutral-400">
                        POST
                      </span>
                    </div>
                    <p class="truncate font-mono text-xs text-indigo-300">{endpoint.url}</p>
                    <p class="text-[11px] text-neutral-500">{endpoint.description}</p>
                  </div>
                  <div class="shrink-0">
                    <Button
                      type="button"
                      variant={isCopied() ? "violet" : "secondary"}
                      size="sm"
                      aria-label={`Copy ${endpoint.label} URL`}
                      onClick={() => handleCopyEndpoint(endpoint.key, endpoint.url)}
                    >
                      {isCopied() ? "Copied" : "Copy"}
                    </Button>
                  </div>
                </div>
              );
            }}
          </For>
        </div>
      </Card>

      <Card
        title="Connect a Project"
        description="Link a Cloudflare Worker/Pages service name or GitHub repo slug to its GitHub repository and protected default branch."
      >
        <form onSubmit={handleSubmit} novalidate class="space-y-4">
          <div class="grid gap-4 sm:grid-cols-2">
            <Field name="serviceName">
              <FieldLabel>Service Name</FieldLabel>
              <Input
                id="service-name"
                type="text"
                placeholder="AbdelilahOu/Ar7al.dev"
                value={serviceName()}
                onValueChange={setServiceName}
                class="font-mono"
              />
              <FieldDescription>
                Matches the Worker name or owner/repo string sent in webhook payloads.
              </FieldDescription>
            </Field>

            <Field name="githubOwner">
              <FieldLabel>GitHub Owner</FieldLabel>
              <Input
                id="github-owner"
                type="text"
                placeholder="AbdelilahOu"
                value={githubOwner()}
                onValueChange={setGithubOwner}
                class="font-mono"
              />
              <FieldDescription>
                GitHub username or organization that owns the repo.
              </FieldDescription>
            </Field>

            <Field name="githubRepo">
              <FieldLabel>GitHub Repo</FieldLabel>
              <Input
                id="github-repo"
                type="text"
                placeholder="Ar7al.dev"
                value={githubRepo()}
                onValueChange={setGithubRepo}
                class="font-mono"
              />
              <FieldDescription>Repository name without the owner prefix.</FieldDescription>
            </Field>

            <Field name="defaultBranch">
              <FieldLabel>Default Branch</FieldLabel>
              <Input
                id="default-branch"
                type="text"
                placeholder="main"
                value={defaultBranch()}
                onValueChange={setDefaultBranch}
                class="font-mono"
              />
              <FieldDescription>
                Protected base branch for fix PRs. Juryrigg always opens a separate branch.
              </FieldDescription>
            </Field>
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
            <Button type="submit" variant="primary" disabled={isCreating()}>
              {isCreating() ? "Connecting..." : "Connect Project"}
            </Button>
          </div>
        </form>
      </Card>

      <Card
        title="Connected Projects"
        description="Active projects route incoming Cloudflare and GitHub alerts to their linked repository for diagnosis."
        actions={
          <span class="rounded-full border border-neutral-800 bg-neutral-950 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-neutral-300">
            {props.mappings.length} {props.mappings.length === 1 ? "project" : "projects"}
          </span>
        }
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
              Loading connected projects...
            </p>
          }
        >
          <Show
            when={props.mappings.length > 0}
            fallback={
              <EmptyState
                title="No connected projects yet"
                description="Use the form above to link your first Worker or GitHub repository so Juryrigg can inspect errors and propose fix PRs."
              />
            }
          >
            <ul class="divide-y divide-neutral-800/80">
              <For each={props.mappings}>
                {(mapping) => {
                  const isToggling = () => pendingToggleId() === mapping.id;
                  const isDeleting = () => pendingDeleteId() === mapping.id;
                  const isBusy = () => isToggling() || isDeleting();

                  return (
                    <li class="flex flex-col gap-3 py-4 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0 space-y-1.5">
                        <div class="flex flex-wrap items-center gap-2">
                          <span class="font-mono text-sm font-semibold tracking-tight text-neutral-100">
                            {mapping.serviceName}
                          </span>
                          <span
                            class={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                              mapping.enabled
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                : "border-neutral-700/80 bg-neutral-800/80 text-neutral-400"
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              class={`h-1.5 w-1.5 rounded-full ${
                                mapping.enabled ? "bg-emerald-400" : "bg-neutral-500"
                              }`}
                            />
                            {mapping.enabled ? "Enabled" : "Disabled"}
                          </span>
                        </div>
                        <div class="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
                          <span class="font-mono text-neutral-300">
                            {mapping.githubOwner}/{mapping.githubRepo}
                          </span>
                          <span aria-hidden="true" class="text-neutral-600">
                            ·
                          </span>
                          <span class="inline-flex items-center gap-1 rounded-md border border-neutral-800 bg-neutral-950/90 px-2 py-0.5 font-mono text-[11px] text-neutral-300">
                            <span class="text-neutral-500">base</span>
                            <span>{mapping.defaultBranch}</span>
                          </span>
                        </div>
                      </div>

                      <div class="flex shrink-0 items-center gap-3">
                        <Switch
                          checked={mapping.enabled}
                          disabled={isBusy()}
                          aria-label={`Toggle ${mapping.serviceName}`}
                          aria-busy={isToggling() ? "true" : undefined}
                          onCheckedChange={(next) => handleToggle(mapping, next)}
                        />
                        <ConfirmDialog
                          title={`Disconnect ${mapping.serviceName}?`}
                          description={`Stop routing alerts from ${mapping.serviceName} to ${mapping.githubOwner}/${mapping.githubRepo}.`}
                          triggerLabel={isDeleting() ? "Deleting..." : "Delete"}
                          triggerAriaLabel={`Delete ${mapping.serviceName}`}
                          triggerVariant="danger"
                          triggerDisabled={isBusy()}
                          confirmLabel="Confirm Delete"
                          pendingAnnouncement={`Deleting ${mapping.serviceName}`}
                          onConfirm={() => handleDelete(mapping.id)}
                        />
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
