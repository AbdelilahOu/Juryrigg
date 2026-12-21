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
}

const PIPELINE_STAGES: readonly PipelineStage[] = [
  {
    step: "01",
    title: "Monitor",
    tag: "Logpush · Webhooks",
    description:
      "Ingests Cloudflare Workers exceptions, 5xx spikes, and failing GitHub PRs with D1/KV alert deduplication.",
  },
  {
    step: "02",
    title: "Clef 2 Triage",
    tag: "@cf/cloudflare/clef-2",
    description:
      "Separates real code bugs from transient blips and setup noise before opening a single repository file.",
  },
  {
    step: "03",
    title: "Workers AI Diagnose",
    tag: "Artifacts · 2-Pass AI",
    description:
      "Reads targeted source files via Cloudflare Artifacts, verifies the root cause, and drafts a minimal unified diff.",
  },
  {
    step: "04",
    title: "Email Approval & PR",
    tag: "Workflows · Zero Auto-Merge",
    description:
      "Pauses durably at zero CPU until you approve. Pushes a squashed branch and opens a PR—never touches main.",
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
      <main class="bg-[#09090b] text-[#f4f4f5]">
        <div class="mx-auto flex max-w-6xl flex-col gap-16 px-4 py-14 sm:px-6 sm:py-20">
          {/* Hero */}
          <section class="max-w-3xl space-y-6">
            <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
              JURYRIGG // AUTONOMOUS EDGE AUTO-FIX
            </p>

            <div class="inline-flex flex-wrap items-center gap-2.5">
              <div
                role="status"
                aria-live="polite"
                class="inline-flex items-center gap-2 rounded-none border border-[#27272a] bg-[#111113] px-3 py-1 text-xs text-[#a1a1aa]"
              >
                <span
                  aria-hidden="true"
                  class={`h-2 w-2 rounded-none ${
                    healthCheck.isPending
                      ? "animate-pulse bg-amber-400"
                      : isConnected()
                        ? "bg-emerald-400"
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

              <span class="rounded-none border border-[#27272a] bg-[#18181b] px-2.5 py-1 text-[11px] uppercase tracking-[0.08em] text-[#a1a1aa]">
                Human-in-the-loop
              </span>
            </div>

            <div class="space-y-4">
              <h1 class="text-3xl font-bold tracking-tight text-[#fafafa] sm:text-5xl">
                Diagnose production failures.{" "}
                <span class="text-[#71717a]">Ship patches only when you say so.</span>
              </h1>
              <p class="max-w-2xl text-sm leading-relaxed text-[#a1a1aa] sm:text-base">
                Juryrigg is an autonomous observability and auto-fix console built on Cloudflare
                Workers. It triages noisy alerts, inspects code through Artifacts, drafts verified
                diffs with Workers AI, and waits for your sign-off before opening a PR.
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-3 pt-1">
              <Button
                href="/dashboard"
                variant="primary"
                size="md"
                class="rounded-none border-zinc-50 bg-zinc-50 font-bold text-zinc-950 shadow-none hover:bg-zinc-200 focus-visible:outline-zinc-100"
              >
                {isSignedIn() ? "Open Console" : "Launch Console"}
              </Button>
              <Show
                when={isSignedIn()}
                fallback={
                  <Button
                    href="/login"
                    variant="secondary"
                    size="md"
                    class="rounded-none border-[#27272a] bg-[#111113] text-[#fafafa] shadow-none hover:border-[#3f3f46] hover:bg-[#18181b] focus-visible:outline-zinc-100"
                  >
                    Sign In
                  </Button>
                }
              >
                <Button
                  href="/dashboard/services"
                  variant="secondary"
                  size="md"
                  class="rounded-none border-[#27272a] bg-[#111113] text-[#fafafa] shadow-none hover:border-[#3f3f46] hover:bg-[#18181b] focus-visible:outline-zinc-100"
                >
                  Manage Projects
                </Button>
              </Show>
            </div>
          </section>

          {/* 4-Stage Pipeline */}
          <section
            aria-labelledby="pipeline-heading"
            class="space-y-5 border-t border-[#27272a] pt-10"
          >
            <div class="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
                  JURYRIGG // EXECUTION PIPELINE
                </p>
                <h2
                  id="pipeline-heading"
                  class="mt-1.5 text-xl font-bold tracking-tight text-[#fafafa]"
                >
                  Four durable stages from alert to reviewed pull request
                </h2>
              </div>
              <p class="text-xs text-[#71717a]">
                Monitor → Clef 2 → Workers AI → Approval &amp; PR
              </p>
            </div>

            <ol class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <For each={PIPELINE_STAGES}>
                {(stage) => (
                  <li class="flex flex-col justify-between rounded-none border border-[#27272a] bg-[#111113] p-5 transition-colors hover:border-[#3f3f46] hover:bg-[#18181b]">
                    <div class="space-y-3">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-xs font-bold text-[#71717a]">{stage.step}</span>
                        <span class="rounded-none border border-[#27272a] bg-[#09090b] px-2 py-0.5 text-[10px] uppercase tracking-[0.06em] text-[#a1a1aa]">
                          {stage.tag}
                        </span>
                      </div>

                      <h3 class="text-base font-bold tracking-tight text-[#fafafa]">
                        {stage.title}
                      </h3>
                      <p class="text-xs leading-relaxed text-[#a1a1aa]">{stage.description}</p>
                    </div>
                  </li>
                )}
              </For>
            </ol>
          </section>

          {/* Guarantees strip */}
          <section
            aria-label="Safety invariants"
            class="grid gap-6 border-t border-[#27272a] pt-8 sm:grid-cols-3"
          >
            <For each={GUARANTEES}>
              {(item) => (
                <div class="space-y-1.5">
                  <h3 class="flex items-center gap-2 text-sm font-bold text-[#fafafa]">
                    <span aria-hidden="true" class="h-1.5 w-1.5 rounded-none bg-zinc-50" />
                    {item.label}
                  </h3>
                  <p class="text-xs leading-relaxed text-[#a1a1aa]">{item.detail}</p>
                </div>
              )}
            </For>
          </section>
        </div>
      </main>
    </>
  );
}
