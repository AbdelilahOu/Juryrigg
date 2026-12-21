import { Title } from "@solidjs/meta";
import type { JSX } from "@solidjs/web";
import { useQuery } from "@tanstack/solid-query";
import { For, Show } from "solid-js";

import { Button } from "~/components/ui";
import { useSession } from "~/lib/auth-client";
import { orpc } from "~/utils/orpc";

interface PipelineStage {
  step: string;
  title: string;
  tag: string;
  description: string;
  accentClass: string;
}

const PIPELINE_STAGES: readonly PipelineStage[] = [
  {
    step: "01",
    title: "Monitor",
    tag: "Logpush · Webhooks",
    description:
      "Ingests Cloudflare Workers exceptions, 5xx spikes, and failing GitHub PRs with D1/KV alert deduplication.",
    accentClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-300",
  },
  {
    step: "02",
    title: "Clef 2 Triage",
    tag: "@cf/cloudflare/clef-2",
    description:
      "Separates real code bugs from transient blips and setup noise before opening a single repository file.",
    accentClass: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  },
  {
    step: "03",
    title: "Workers AI Diagnose",
    tag: "Artifacts · 2-Pass AI",
    description:
      "Reads targeted source files via Cloudflare Artifacts, verifies the root cause, and drafts a minimal unified diff.",
    accentClass: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  },
  {
    step: "04",
    title: "Email Approval & PR",
    tag: "Workflows · Zero Auto-Merge",
    description:
      "Pauses durably at zero CPU until you approve. Pushes a squashed branch and opens a PR—never touches main.",
    accentClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
];

const GUARANTEES = [
  {
    label: "Zero autonomous merges",
    detail: "Every patch branch requires explicit human approval before anything touches GitHub.",
  },
  {
    label: "Edge-native execution",
    detail: "Cloudflare Workflows, D1, KV, Artifacts, and Workers AI with zero external runners.",
  },
  {
    label: "Disciplined file reads",
    detail:
      "Targeted readFile lookups during diagnosis; ephemeral forks are deleted right after push.",
  },
] as const;

export default function Home(): JSX.Element {
  const session = useSession();
  const healthCheck = useQuery(() => ({
    ...orpc.healthCheck.queryOptions(),
    deferStream: true,
  }));

  const isConnected = () => healthCheck.data === "OK";
  const isSignedIn = () => !session().isPending && Boolean(session().data);

  return (
    <>
      <Title>Juryrigg · Autonomous Edge Auto-Fix</Title>
      <main class="relative isolate overflow-hidden bg-neutral-950">
        <div
          aria-hidden="true"
          class="pointer-events-none absolute inset-x-0 -top-32 -z-10 mx-auto h-80 max-w-4xl rounded-full bg-indigo-500/10 blur-3xl"
        />

        <div class="mx-auto flex max-w-6xl flex-col gap-16 px-4 py-14 sm:px-6 sm:py-20">
          {/* Hero */}
          <section class="max-w-3xl space-y-6">
            <div class="inline-flex flex-wrap items-center gap-2.5">
              <div
                role="status"
                aria-live="polite"
                class="inline-flex items-center gap-2 rounded-full border border-neutral-800 bg-neutral-900/80 px-3 py-1 font-mono text-xs text-neutral-300"
              >
                <span
                  aria-hidden="true"
                  class={`h-2 w-2 rounded-full ${
                    healthCheck.isPending
                      ? "animate-pulse bg-amber-400"
                      : isConnected()
                        ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]"
                        : "bg-rose-400"
                  }`}
                />
                <span>
                  {healthCheck.isPending
                    ? "API · Checking status..."
                    : isConnected()
                      ? "API · Operational"
                      : "API · Disconnected"}
                </span>
              </div>

              <span class="rounded-full border border-indigo-500/25 bg-indigo-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-indigo-300">
                Human-in-the-loop
              </span>
            </div>

            <div class="space-y-4">
              <h1 class="text-4xl font-semibold tracking-tight text-neutral-50 sm:text-5xl">
                Diagnose production failures.{" "}
                <span class="text-neutral-400">Ship patches only when you say so.</span>
              </h1>
              <p class="max-w-2xl text-base leading-relaxed text-neutral-400 sm:text-lg">
                Juryrigg is an autonomous observability and auto-fix console built on Cloudflare
                Workers. It triages noisy alerts, inspects code through Artifacts, drafts verified
                diffs with Workers AI, and waits for your sign-off before opening a PR.
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-3 pt-1">
              <Button href="/dashboard" variant="primary" size="md">
                {isSignedIn() ? "Open Console" : "Launch Console"}
              </Button>
              <Show
                when={isSignedIn()}
                fallback={
                  <Button href="/login" variant="secondary" size="md">
                    Sign In
                  </Button>
                }
              >
                <Button href="/dashboard/services" variant="secondary" size="md">
                  Manage Projects
                </Button>
              </Show>
            </div>
          </section>

          {/* 4-Stage Pipeline */}
          <section aria-labelledby="pipeline-heading" class="space-y-5">
            <div class="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p class="font-mono text-xs uppercase tracking-widest text-indigo-400">
                  Execution Pipeline
                </p>
                <h2
                  id="pipeline-heading"
                  class="mt-1 text-xl font-semibold tracking-tight text-neutral-100"
                >
                  Four durable stages from alert to reviewed pull request
                </h2>
              </div>
              <p class="font-mono text-xs text-neutral-500">
                Monitor → Clef 2 → Workers AI → Approval &amp; PR
              </p>
            </div>

            <ol class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <For each={PIPELINE_STAGES}>
                {(stage) => (
                  <li class="group flex flex-col justify-between rounded-xl border border-neutral-800/90 bg-neutral-900/50 p-5 transition-colors hover:border-neutral-700/90 hover:bg-neutral-900/80">
                    <div class="space-y-3">
                      <div class="flex items-center justify-between gap-2">
                        <span class="font-mono text-xs font-semibold text-neutral-500">
                          {stage.step}
                        </span>
                        <span
                          class={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${stage.accentClass}`}
                        >
                          {stage.tag}
                        </span>
                      </div>

                      <h3 class="text-base font-semibold tracking-tight text-neutral-100">
                        {stage.title}
                      </h3>
                      <p class="text-sm leading-relaxed text-neutral-400">{stage.description}</p>
                    </div>
                  </li>
                )}
              </For>
            </ol>
          </section>

          {/* Guarantees strip */}
          <section
            aria-label="Safety invariants"
            class="grid gap-6 border-t border-neutral-800/80 pt-8 sm:grid-cols-3"
          >
            <For each={GUARANTEES}>
              {(item) => (
                <div class="space-y-1.5">
                  <h3 class="flex items-center gap-2 text-sm font-medium text-neutral-200">
                    <span aria-hidden="true" class="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    {item.label}
                  </h3>
                  <p class="text-xs leading-relaxed text-neutral-400">{item.detail}</p>
                </div>
              )}
            </For>
          </section>
        </div>
      </main>
    </>
  );
}
