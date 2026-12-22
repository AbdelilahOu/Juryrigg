import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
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
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "~/components/ui";

export interface ServiceMappingItem {
  id: string;
  serviceName: string;
  githubOwner: string;
  githubRepo: string;
  defaultBranch: string;
  enabled: boolean;
}

export interface GitHubRepositoryItem {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  defaultBranch: string;
  private: boolean;
  description: string | null;
  htmlUrl: string;
  language: string | null;
  pushedAt: string | null;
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
  githubRepos?: GitHubRepositoryItem[];
  isGitHubConfigured?: boolean;
  isLoadingGitHubRepos?: boolean;
  githubReposError?: string | null;
  onRefreshGitHubRepos?: () => Promise<void> | void;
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

function formatPushedDate(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return null;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(timestamp));
}

const createMappingFormSchema = z.object({
  serviceName: z.string().trim().min(1, "Service name is required").max(200),
  githubOwner: z.string().trim().min(1, "GitHub owner is required").max(100),
  githubRepo: z.string().trim().min(1, "GitHub repository is required").max(100),
  defaultBranch: z.string().trim().min(1, "Default branch is required").max(100),
});

export function ServiceMappingsPanel(props: ServiceMappingsPanelProps): JSX.Element {
  const [connectTab, setConnectTab] = createSignal<"github" | "manual">("github");
  const [repoSearch, setRepoSearch] = createSignal("");
  const [connectingRepoId, setConnectingRepoId] = createSignal<number | null>(null);
  const [pickerError, setPickerError] = createSignal<string | null>(null);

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

  const connectedRepoKeys = createMemo(() => {
    const keys = new Set<string>();
    for (const mapping of props.mappings) {
      keys.add(`${mapping.githubOwner.toLowerCase()}/${mapping.githubRepo.toLowerCase()}`);
      keys.add(mapping.serviceName.toLowerCase());
    }
    return keys;
  });

  const filteredGitHubRepos = createMemo(() => {
    const allRepos = props.githubRepos ?? [];
    const needle = repoSearch().trim().toLowerCase();
    if (!needle) {
      return allRepos;
    }
    return allRepos.filter((repo) => {
      const haystack = [
        repo.fullName,
        repo.name,
        repo.owner,
        repo.description ?? "",
        repo.language ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  });

  const isGitHubConfigured = () => props.isGitHubConfigured !== false;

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

  const handleConnectGitHubRepo = async (repo: GitHubRepositoryItem) => {
    setPickerError(null);
    setActionError(null);
    setConnectingRepoId(repo.id);
    try {
      await props.onCreate({
        serviceName: repo.fullName,
        githubOwner: repo.owner,
        githubRepo: repo.name,
        defaultBranch: repo.defaultBranch || "main",
      });
    } catch (error) {
      setPickerError(
        error instanceof Error ? error.message : `Failed to connect ${repo.fullName}.`,
      );
    } finally {
      setConnectingRepoId(null);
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
    <div class="space-y-6 font-mono">
      <div class="rounded-none border border-zinc-800 bg-[#111113] px-5 py-4">
        <div class="flex items-start gap-3">
          <span aria-hidden="true" class="mt-1 h-2 w-2 shrink-0 rounded-none bg-zinc-50" />
          <div class="space-y-1">
            <h3 class="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-100">
              Why link your projects?
            </h3>
            <p class="text-xs leading-relaxed text-zinc-400">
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
                <div class="flex flex-col gap-2.5 rounded-none border border-zinc-800 bg-zinc-950 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div class="min-w-0 space-y-1">
                    <div class="flex items-center gap-2">
                      <span class="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-200">
                        {endpoint.label}
                      </span>
                      <span class="rounded-none border border-zinc-800 bg-[#111113] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-zinc-400">
                        POST
                      </span>
                    </div>
                    <p class="truncate font-mono text-xs text-zinc-100">{endpoint.url}</p>
                    <p class="text-[11px] text-zinc-500">{endpoint.description}</p>
                  </div>
                  <div class="shrink-0">
                    <Button
                      type="button"
                      variant={isCopied() ? "primary" : "secondary"}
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
        description="Search and connect your GitHub repositories in one click, or map a custom Cloudflare Worker service name manually."
      >
        <Tabs
          value={connectTab()}
          onValueChange={(next) => {
            if (next === "github" || next === "manual") {
              setConnectTab(next);
            }
          }}
          class="space-y-4"
        >
          <TabsList aria-label="Project connection method" class="w-fit">
            <TabsTab value="github">GitHub Repositories</TabsTab>
            <TabsTab value="manual">Manual / Worker</TabsTab>
          </TabsList>

          <TabsPanel value="github" class="space-y-4">
            <Show
              when={isGitHubConfigured()}
              fallback={
                <div class="space-y-3 rounded-none border border-zinc-800 bg-zinc-950 p-4">
                  <div class="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      class="mt-1 h-2 w-2 shrink-0 rounded-none bg-amber-400"
                    />
                    <div class="space-y-1">
                      <p class="text-xs font-semibold text-zinc-100">
                        GitHub token (GITHUB_TOKEN) is not configured
                      </p>
                      <p class="text-xs leading-relaxed text-zinc-400">
                        Add a GitHub personal access token to your server environment to search and
                        connect your repositories in one click. You can still link a repository
                        manually below.
                      </p>
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setConnectTab("manual");
                      }}
                    >
                      Switch to Manual / Worker
                    </Button>
                    <Button href="/docs#self-hosting" variant="secondary" size="sm">
                      Self-Hosting Docs
                    </Button>
                  </div>
                </div>
              }
            >
              <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div class="relative flex-1">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 16 16"
                    fill="none"
                    class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
                  >
                    <circle cx="7" cy="7" r="4.75" stroke="currentColor" stroke-width="1.5" />
                    <path
                      d="M10.75 10.75L14 14"
                      stroke="currentColor"
                      stroke-width="1.5"
                      stroke-linecap="square"
                    />
                  </svg>
                  <input
                    id="github-repo-search"
                    type="search"
                    aria-label="Search GitHub repositories"
                    placeholder="Search your GitHub repositories..."
                    value={repoSearch()}
                    onInput={(event) => setRepoSearch(event.currentTarget.value)}
                    class="w-full rounded-none border border-zinc-800 bg-zinc-950 py-2 pr-9 pl-9 font-mono text-[13px] text-zinc-50 placeholder:text-zinc-600 transition-colors hover:border-zinc-700 focus:border-zinc-400 focus:outline-none"
                  />
                  <Show when={repoSearch().length > 0}>
                    <button
                      type="button"
                      aria-label="Clear repository search"
                      onClick={() => setRepoSearch("")}
                      class="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer px-1 font-mono text-xs text-zinc-500 hover:text-zinc-200"
                    >
                      ×
                    </button>
                  </Show>
                </div>

                <Show when={props.onRefreshGitHubRepos}>
                  {(refresh) => (
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      disabled={props.isLoadingGitHubRepos}
                      onClick={() => refresh()()}
                    >
                      {props.isLoadingGitHubRepos ? "Refreshing..." : "Refresh"}
                    </Button>
                  )}
                </Show>
              </div>

              <Show when={pickerError()}>
                {(message) => (
                  <p
                    role="alert"
                    class="rounded-none border border-rose-500/40 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-300"
                  >
                    {message()}
                  </p>
                )}
              </Show>

              <Show
                when={!props.isLoadingGitHubRepos}
                fallback={
                  <div
                    role="status"
                    class="flex items-center justify-center gap-2.5 rounded-none border border-zinc-800 bg-zinc-950 py-10 text-xs text-zinc-400"
                  >
                    <span
                      aria-hidden="true"
                      class="h-2 w-2 animate-pulse rounded-none bg-zinc-400"
                    />
                    <span>Loading repositories from GitHub...</span>
                  </div>
                }
              >
                <Show
                  when={!props.githubReposError}
                  fallback={
                    <div
                      role="alert"
                      class="flex flex-col gap-3 rounded-none border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-300 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <span>{props.githubReposError}</span>
                      <Show when={props.onRefreshGitHubRepos}>
                        {(refresh) => (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => refresh()()}
                          >
                            Retry
                          </Button>
                        )}
                      </Show>
                    </div>
                  }
                >
                  <Show
                    when={(props.githubRepos?.length ?? 0) > 0}
                    fallback={
                      <EmptyState
                        title="No GitHub repositories found"
                        description="No repositories were returned for the configured GITHUB_TOKEN. Verify your token scopes or connect a repository manually."
                        action={
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setConnectTab("manual");
                            }}
                          >
                            Enter Manually
                          </Button>
                        }
                      />
                    }
                  >
                    <div class="space-y-2">
                      <div class="flex items-center justify-between text-[11px] uppercase tracking-[0.06em] text-zinc-500">
                        <span>
                          Showing {filteredGitHubRepos().length} of {props.githubRepos?.length ?? 0}{" "}
                          {(props.githubRepos?.length ?? 0) === 1 ? "repository" : "repositories"}
                        </span>
                        <span>Sorted by recent push</span>
                      </div>

                      <Show
                        when={filteredGitHubRepos().length > 0}
                        fallback={
                          <div class="flex flex-col items-center justify-center gap-3 rounded-none border border-dashed border-zinc-800 bg-zinc-950 px-4 py-8 text-center">
                            <p class="text-xs text-zinc-400">
                              No repositories match{" "}
                              <span class="text-zinc-100">{repoSearch()}</span>
                            </p>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setRepoSearch("");
                              }}
                            >
                              Clear search
                            </Button>
                          </div>
                        }
                      >
                        <ul
                          aria-label="Available GitHub repositories"
                          class="max-h-80 divide-y divide-zinc-800 overflow-y-auto rounded-none border border-zinc-800 bg-zinc-950"
                        >
                          <For each={filteredGitHubRepos()}>
                            {(repo) => {
                              const isConnected = () =>
                                connectedRepoKeys().has(repo.fullName.toLowerCase()) ||
                                connectedRepoKeys().has(
                                  `${repo.owner.toLowerCase()}/${repo.name.toLowerCase()}`,
                                );
                              const isConnecting = () => connectingRepoId() === repo.id;
                              const isBusy = () => connectingRepoId() !== null;
                              const pushedLabel = () => formatPushedDate(repo.pushedAt);

                              return (
                                <li class="flex flex-col gap-3 px-4 py-3 transition-colors hover:bg-[#111113] sm:flex-row sm:items-center sm:justify-between">
                                  <div class="min-w-0 space-y-1">
                                    <div class="flex flex-wrap items-center gap-2">
                                      <span class="truncate text-xs font-bold text-zinc-50 sm:text-sm">
                                        {repo.fullName}
                                      </span>
                                      <span
                                        class={`rounded-none border px-1.5 py-0.5 text-[10px] uppercase tracking-[0.06em] ${
                                          repo.private
                                            ? "border-zinc-700 bg-zinc-900 text-zinc-300"
                                            : "border-zinc-800 bg-[#111113] text-zinc-500"
                                        }`}
                                      >
                                        {repo.private ? "Private" : "Public"}
                                      </span>
                                      <span class="inline-flex items-center gap-1 rounded-none border border-zinc-800 bg-[#111113] px-1.5 py-0.5 text-[10px] text-zinc-300">
                                        <span class="uppercase tracking-[0.06em] text-zinc-500">
                                          branch
                                        </span>
                                        <span>{repo.defaultBranch}</span>
                                      </span>
                                      <Show when={repo.language}>
                                        {(lang) => (
                                          <span class="text-[10px] uppercase tracking-[0.06em] text-zinc-500">
                                            {lang()}
                                          </span>
                                        )}
                                      </Show>
                                    </div>
                                    <Show when={repo.description || pushedLabel()}>
                                      <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-500">
                                        <Show when={repo.description}>
                                          {(desc) => <span class="truncate">{desc()}</span>}
                                        </Show>
                                        <Show when={repo.description && pushedLabel()}>
                                          <span aria-hidden="true">·</span>
                                        </Show>
                                        <Show when={pushedLabel()}>
                                          {(date) => <span class="shrink-0">Updated {date()}</span>}
                                        </Show>
                                      </div>
                                    </Show>
                                  </div>

                                  <div class="shrink-0">
                                    <Show
                                      when={!isConnected()}
                                      fallback={
                                        <span class="inline-flex items-center gap-1.5 rounded-none border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-emerald-300">
                                          <span
                                            aria-hidden="true"
                                            class="h-1.5 w-1.5 rounded-none bg-emerald-400"
                                          />
                                          Connected
                                        </span>
                                      }
                                    >
                                      <Button
                                        type="button"
                                        variant="primary"
                                        size="sm"
                                        disabled={isBusy()}
                                        aria-label={`Connect ${repo.fullName}`}
                                        onClick={() => handleConnectGitHubRepo(repo)}
                                      >
                                        {isConnecting() ? "Connecting..." : "Connect"}
                                      </Button>
                                    </Show>
                                  </div>
                                </li>
                              );
                            }}
                          </For>
                        </ul>
                      </Show>
                    </div>
                  </Show>
                </Show>
              </Show>

              <p class="text-[11px] text-zinc-500">
                Clicking Connect automatically sets service name, owner, repository, and default
                branch. Mapping a custom Cloudflare Worker script name?{" "}
                <button
                  type="button"
                  onClick={() => setConnectTab("manual")}
                  class="cursor-pointer text-zinc-300 underline underline-offset-4 hover:text-zinc-50"
                >
                  Use Manual / Worker
                </button>
                .
              </p>
            </Show>
          </TabsPanel>

          <TabsPanel value="manual">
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
                    class="rounded-none border border-rose-500/40 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-300"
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
          </TabsPanel>
        </Tabs>
      </Card>

      <Card
        title="Connected Projects"
        description="Active projects route incoming Cloudflare and GitHub alerts to their linked repository for diagnosis."
        actions={
          <span class="rounded-none border border-zinc-800 bg-zinc-950 px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.06em] tabular-nums text-zinc-300">
            {props.mappings.length} {props.mappings.length === 1 ? "project" : "projects"}
          </span>
        }
      >
        <Show when={props.error || actionError()}>
          {(message) => (
            <p
              role="alert"
              class="mb-4 rounded-none border border-rose-500/40 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-300"
            >
              {message()}
            </p>
          )}
        </Show>

        <Show
          when={!props.isLoading}
          fallback={
            <p role="status" class="py-8 text-center font-mono text-xs text-zinc-400">
              Loading connected projects...
            </p>
          }
        >
          <Show
            when={props.mappings.length > 0}
            fallback={
              <EmptyState
                title="No connected projects yet"
                description="Search and connect one of your GitHub repositories above, or add a custom Worker mapping so Juryrigg can inspect errors and propose fix PRs."
              />
            }
          >
            <ul class="divide-y divide-zinc-800">
              <For each={props.mappings}>
                {(mapping) => {
                  const isToggling = () => pendingToggleId() === mapping.id;
                  const isDeleting = () => pendingDeleteId() === mapping.id;
                  const isBusy = () => isToggling() || isDeleting();

                  return (
                    <li class="flex flex-col gap-3 py-4 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0 space-y-1.5">
                        <div class="flex flex-wrap items-center gap-2">
                          <span class="font-mono text-sm font-bold tracking-tight text-zinc-50">
                            {mapping.serviceName}
                          </span>
                          <span
                            class={`inline-flex items-center gap-1.5 rounded-none border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] ${
                              mapping.enabled
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                                : "border-zinc-700 bg-zinc-900 text-zinc-400"
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              class={`h-1.5 w-1.5 rounded-none ${
                                mapping.enabled ? "bg-emerald-400" : "bg-zinc-500"
                              }`}
                            />
                            {mapping.enabled ? "Enabled" : "Disabled"}
                          </span>
                        </div>
                        <div class="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                          <span class="font-mono text-zinc-300">
                            {mapping.githubOwner}/{mapping.githubRepo}
                          </span>
                          <span aria-hidden="true" class="text-zinc-600">
                            ·
                          </span>
                          <span class="inline-flex items-center gap-1 rounded-none border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] text-zinc-200">
                            <span class="uppercase tracking-[0.06em] text-zinc-500">base</span>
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
