import type { JSX } from "@solidjs/web";
import { createSignal, For, onCleanup, Show } from "solid-js";

import { Button } from "~/components/ui";
import { ArchitectureDiagram } from "./architecture-diagram";
import { FeatureVisuals } from "./feature-visuals";
import { HeroPipelineVisual } from "./hero-pipeline-visual";

export interface LandingPageProps {
  isSignedIn: boolean;
  isHealthPending: boolean;
  isConnected: boolean;
}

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

const HERO_METRICS = [
  {
    value: "0 ms",
    label: "Idle Worker CPU during approval waits",
  },
  {
    value: "0.01 ops",
    label: "Per Artifacts repo.readFile() inspection",
  },
  {
    value: "0",
    label: "Autonomous merges or direct pushes to main",
  },
  {
    value: "2",
    label: "Accounts needed to self-host (Cloudflare + GitHub)",
  },
] as const;

const CLOUDFLARE_STACK = [
  {
    name: "Cloudflare Workflows",
    role: "Durable State Machine",
    detail: "Orchestrates multi-step diagnosis and hibernates on step.waitForEvent().",
  },
  {
    name: "Cloudflare Artifacts",
    role: "Programmable Git Storage",
    detail: "Cheap readFile() reads on diagnosis; ephemeral shallow fork on approval.",
  },
  {
    name: "Clef 2 + Workers AI",
    role: "Triage & 2-Pass Diffs",
    detail: "Clef 2 gates noise; Qwen 2.5 Coder 32B verifies bugs & dry-runs diffs.",
  },
  {
    name: "D1 + Workers KV",
    role: "State & Deduplication",
    detail: "Stores connected repos, incidents, diagnoses, and stack-trace fingerprints.",
  },
  {
    name: "Cloudflare Email Service",
    role: "Human Approval Loop",
    detail: "Delivers signed, single-use approve/reject links directly to your inbox.",
  },
  {
    name: "Private Service Binding",
    role: "Zero-Exposure API",
    detail: "apps/server runs with workersDev: false—only reachable from apps/web.",
  },
] as const;

const SELF_HOST_SNIPPET = `git clone https://github.com/AbdelilahOu/Juryrigg.git
cd Juryrigg && bun install
bun run env:generate
bun run --cwd packages/infra deploy -- --stage prod --yes --no-input`;

export function LandingPage(props: LandingPageProps): JSX.Element {
  const [copiedDeploy, setCopiedDeploy] = createSignal(false);

  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    if (copyTimer !== undefined) {
      clearTimeout(copyTimer);
    }
  });

  const handleCopyDeploy = async () => {
    try {
      await navigator.clipboard?.writeText(SELF_HOST_SNIPPET);
      setCopiedDeploy(true);
      if (copyTimer !== undefined) {
        clearTimeout(copyTimer);
      }
      copyTimer = setTimeout(() => setCopiedDeploy(false), 2000);
    } catch {
      // Clipboard unavailable in restricted environments
    }
  };

  return (
    <main class="bg-[#09090b] text-[#f4f4f5]">
      {/* Hero Section */}
      <section class="relative overflow-hidden border-b border-[#27272a]">
        <div
          aria-hidden="true"
          class="jr-grid-surface pointer-events-none absolute inset-0 opacity-45 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_80%)]"
        />

        <div class="relative mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <div class="grid items-start gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Hero Copy */}
            <div class="jr-animate-fade-up space-y-6 lg:col-span-6">
              <p class="text-[11px] uppercase tracking-[0.1em] text-[#71717a]">
                JURYRIGG // AUTONOMOUS EDGE AUTO-FIX
              </p>

              <div class="inline-flex flex-wrap items-center gap-2">
                <div
                  role="status"
                  aria-live="polite"
                  class="inline-flex items-center gap-2 rounded-none border border-[#27272a] bg-[#111113] px-3 py-1 text-xs text-[#a1a1aa]"
                >
                  <span
                    aria-hidden="true"
                    class={`h-2 w-2 rounded-none ${
                      props.isHealthPending
                        ? "animate-pulse bg-amber-400"
                        : props.isConnected
                          ? "jr-animate-beacon bg-emerald-400"
                          : "bg-rose-400"
                    }`}
                  />
                  <span>
                    {props.isHealthPending
                      ? "API · Checking status..."
                      : props.isConnected
                        ? "API · Operational"
                        : "API · Disconnected"}
                  </span>
                </div>

                <span class="rounded-none border border-[#27272a] bg-[#18181b] px-2.5 py-1 text-[11px] uppercase tracking-[0.08em] text-[#a1a1aa]">
                  Human-in-the-loop
                </span>

                <span class="rounded-none border border-[#27272a] bg-[#111113] px-2.5 py-1 text-[11px] uppercase tracking-[0.08em] text-zinc-300">
                  Self-Hostable
                </span>
              </div>

              <div class="space-y-4">
                <h1 class="text-3xl font-bold leading-[1.12] tracking-tight text-[#fafafa] sm:text-5xl">
                  Diagnose production failures.{" "}
                  <span class="text-[#71717a]">Ship patches only when you say so.</span>
                </h1>
                <p class="max-w-xl text-sm leading-relaxed text-[#a1a1aa] sm:text-base">
                  Juryrigg is an open, edge-native observability and auto-fix agent built entirely
                  on Cloudflare Workers. It triages noisy alerts with Clef 2, reads source files via
                  Cloudflare Artifacts, dry-runs verified diffs with Workers AI, and waits for your
                  email sign-off before opening a PR.
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  href="/dashboard"
                  variant="primary"
                  size="md"
                  class="rounded-none border-zinc-50 bg-zinc-50 font-bold text-zinc-950 shadow-none hover:bg-zinc-200 focus-visible:outline-zinc-100"
                >
                  {props.isSignedIn ? "Open Console" : "Launch Console"}
                </Button>
                <Button
                  href="/docs"
                  variant="secondary"
                  size="md"
                  class="rounded-none border-[#27272a] bg-[#111113] text-[#fafafa] shadow-none hover:border-[#3f3f46] hover:bg-[#18181b] focus-visible:outline-zinc-100"
                >
                  Read Docs &amp; Self-Host
                </Button>
                <Show
                  when={props.isSignedIn}
                  fallback={
                    <Button
                      href="/login"
                      variant="ghost"
                      size="md"
                      class="rounded-none text-[#a1a1aa] hover:bg-[#18181b] hover:text-[#fafafa]"
                    >
                      Sign In
                    </Button>
                  }
                >
                  <Button
                    href="/dashboard/services"
                    variant="ghost"
                    size="md"
                    class="rounded-none text-[#a1a1aa] hover:bg-[#18181b] hover:text-[#fafafa]"
                  >
                    Manage Projects
                  </Button>
                </Show>
              </div>
            </div>

            {/* Interactive Animated Pipeline Simulator */}
            <div class="jr-animate-fade-up lg:col-span-6" style={{ "animation-delay": "90ms" }}>
              <HeroPipelineVisual />
            </div>
          </div>

          {/* Architectural Metric Strip */}
          <dl class="mt-14 grid gap-px border border-[#27272a] bg-[#27272a] sm:grid-cols-2 lg:grid-cols-4">
            <For each={HERO_METRICS}>
              {(metric) => (
                <div class="bg-[#0c0c0f] px-5 py-4">
                  <dt class="text-[11px] uppercase tracking-[0.06em] text-[#71717a]">
                    {metric.label}
                  </dt>
                  <dd class="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-[#fafafa]">
                    {metric.value}
                  </dd>
                </div>
              )}
            </For>
          </dl>
        </div>
      </section>

      <div class="mx-auto flex max-w-6xl flex-col gap-20 px-4 py-16 sm:px-6 sm:py-20">
        {/* 4-Stage Pipeline */}
        <section aria-labelledby="pipeline-heading" class="space-y-6">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
                JURYRIGG // EXECUTION PIPELINE
              </p>
              <h2
                id="pipeline-heading"
                class="mt-1.5 text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl"
              >
                Four durable stages from alert to reviewed pull request
              </h2>
            </div>
            <p class="text-xs text-[#71717a]">Monitor → Clef 2 → Workers AI → Approval &amp; PR</p>
          </div>

          <ol class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <For each={PIPELINE_STAGES}>
              {(stage, index) => (
                <li
                  class="group relative flex flex-col justify-between rounded-none border border-[#27272a] bg-[#111113] p-5 transition-colors hover:border-zinc-500 hover:bg-[#18181b]"
                  style={{ "animation-delay": `${index() * 60}ms` }}
                >
                  <div class="space-y-3">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-xs font-bold text-[#71717a] group-hover:text-zinc-300">
                        {stage.step}
                      </span>
                      <span class="rounded-none border border-[#27272a] bg-[#09090b] px-2 py-0.5 text-[10px] uppercase tracking-[0.06em] text-[#a1a1aa]">
                        {stage.tag}
                      </span>
                    </div>

                    <h3 class="text-base font-bold tracking-tight text-[#fafafa]">{stage.title}</h3>
                    <p class="text-xs leading-relaxed text-[#a1a1aa]">{stage.description}</p>
                  </div>
                </li>
              )}
            </For>
          </ol>
        </section>

        {/* Full Animated Architecture Diagram */}
        <section aria-labelledby="architecture-heading" class="space-y-6">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
                JURYRIGG // SYSTEM ARCHITECTURE
              </p>
              <h2
                id="architecture-heading"
                class="mt-1.5 text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl"
              >
                100% Cloudflare edge—from webhook signature to squashed commit
              </h2>
            </div>
            <Button href="/docs#how-it-works" variant="ghost" size="sm">
              Deep dive in Docs →
            </Button>
          </div>

          <ArchitectureDiagram />
        </section>

        {/* Visual Safety & Quota Guarantees */}
        <section aria-labelledby="guarantees-heading" class="space-y-6">
          <div>
            <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
              JURYRIGG // BUILT-IN GUARDRAILS
            </p>
            <h2
              id="guarantees-heading"
              class="mt-1.5 text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl"
            >
              Engineered for human control and Cloudflare free-tier survival
            </h2>
          </div>

          <FeatureVisuals />
        </section>

        {/* Cloudflare Primitives Grid */}
        <section aria-labelledby="stack-heading" class="space-y-6 border-t border-[#27272a] pt-14">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
                JURYRIGG // CLOUDFLARE STACK
              </p>
              <h2
                id="stack-heading"
                class="mt-1.5 text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl"
              >
                Every layer runs natively on Cloudflare primitives
              </h2>
            </div>
            <span class="text-xs text-[#71717a]">Provisioned via Alchemy 2 · Zero wrangler</span>
          </div>

          <div class="grid gap-px border border-[#27272a] bg-[#27272a] sm:grid-cols-2 lg:grid-cols-3">
            <For each={CLOUDFLARE_STACK}>
              {(item) => (
                <div class="space-y-2 bg-[#111113] p-5 transition-colors hover:bg-[#18181b]">
                  <div class="flex items-center justify-between gap-2">
                    <h3 class="text-sm font-bold text-[#fafafa]">{item.name}</h3>
                    <span class="rounded-none border border-[#27272a] bg-[#09090b] px-2 py-0.5 text-[10px] uppercase tracking-[0.06em] text-zinc-400">
                      {item.role}
                    </span>
                  </div>
                  <p class="text-xs leading-relaxed text-[#a1a1aa]">{item.detail}</p>
                </div>
              )}
            </For>
          </div>
        </section>

        {/* Self-Hosting Spotlight */}
        <section
          aria-labelledby="self-host-heading"
          class="overflow-hidden rounded-none border border-[#27272a] bg-[#111113]"
        >
          <div class="grid lg:grid-cols-12">
            <div class="space-y-5 p-6 sm:p-8 lg:col-span-6">
              <p class="text-[11px] uppercase tracking-[0.08em] text-emerald-400">
                SELF-HOSTING // OWN YOUR AGENT
              </p>
              <h2
                id="self-host-heading"
                class="text-2xl font-bold tracking-tight text-[#fafafa] sm:text-3xl"
              >
                Deploy to your own Cloudflare account in minutes
              </h2>
              <p class="text-xs leading-relaxed text-[#a1a1aa] sm:text-sm">
                Juryrigg is designed to be self-hosted with zero third-party orchestration servers.
                All you need is a <strong class="text-zinc-100">Cloudflare account</strong>{" "}
                (Workers, D1, KV, Workflows, Artifacts, Workers AI, Email Service) and a{" "}
                <strong class="text-zinc-100">GitHub token</strong> so Juryrigg can list your repos,
                read failed CI logs, and open approved fix PRs.
              </p>

              <div class="grid gap-3 sm:grid-cols-2">
                <div class="border border-[#27272a] bg-[#09090b] p-3.5">
                  <p class="text-[10px] font-bold uppercase tracking-[0.08em] text-zinc-300">
                    01 · Cloudflare Account
                  </p>
                  <p class="mt-1 text-[11px] leading-relaxed text-zinc-500">
                    Provisions D1, KV, Workflows, Artifacts, Workers AI, and Email Service via
                    Alchemy 2.
                  </p>
                </div>
                <div class="border border-[#27272a] bg-[#09090b] p-3.5">
                  <p class="text-[10px] font-bold uppercase tracking-[0.08em] text-zinc-300">
                    02 · GitHub Token
                  </p>
                  <p class="mt-1 text-[11px] leading-relaxed text-zinc-500">
                    Powers 1-click repository search, CI log fetching, private repo imports, and PR
                    creation.
                  </p>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-3 pt-1">
                <Button href="/docs#self-hosting" variant="primary" size="md">
                  Self-Hosting Guide →
                </Button>
                <Button
                  href="https://github.com/AbdelilahOu/Juryrigg"
                  target="_blank"
                  rel="noreferrer"
                  variant="secondary"
                  size="md"
                >
                  View on GitHub
                </Button>
              </div>
            </div>

            <div class="flex flex-col justify-between border-t border-[#27272a] bg-[#09090b] p-6 sm:p-8 lg:col-span-6 lg:border-t-0 lg:border-l">
              <div class="space-y-3">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-400">
                    QUICKSTART // ALCHEMY DEPLOY
                  </span>
                  <Button
                    type="button"
                    variant={copiedDeploy() ? "primary" : "secondary"}
                    size="sm"
                    onClick={handleCopyDeploy}
                  >
                    {copiedDeploy() ? "Copied" : "Copy"}
                  </Button>
                </div>
                <pre class="overflow-x-auto border border-[#27272a] bg-[#111113] p-4 text-xs leading-relaxed text-zinc-200">
                  <code>{SELF_HOST_SNIPPET}</code>
                </pre>
              </div>

              <div class="mt-6 space-y-2 border-t border-[#27272a] pt-4 text-[11px] text-zinc-400">
                <p>
                  <span class="text-emerald-400">✓</span> Set{" "}
                  <code class="text-zinc-200">GITHUB_TOKEN</code>,{" "}
                  <code class="text-zinc-200">BETTER_AUTH_SECRET</code>, and{" "}
                  <code class="text-zinc-200">CLOUDFLARE_API_TOKEN</code> in your{" "}
                  <code class="text-zinc-200">.env</code> files.
                </p>
                <p>
                  <span class="text-emerald-400">✓</span> Connect your repositories directly from{" "}
                  <code class="text-zinc-200">/dashboard/services</code> and point GitHub webhooks
                  at <code class="text-zinc-200">/webhooks/github</code>.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Footer */}
      <footer class="border-t border-[#27272a] bg-[#09090b]">
        <div class="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-xs text-[#71717a] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div class="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              class="flex h-6 w-6 items-center justify-center rounded-none bg-zinc-50 text-[10px] font-bold text-zinc-950"
            >
              JR
            </span>
            <span class="font-bold text-zinc-200">Juryrigg</span>
            <span aria-hidden="true">·</span>
            <span>Human-in-the-loop edge auto-fix on Cloudflare</span>
          </div>

          <div class="flex flex-wrap items-center gap-4">
            <a href="/docs" class="transition-colors hover:text-zinc-100">
              Docs
            </a>
            <a href="/docs#self-hosting" class="transition-colors hover:text-zinc-100">
              Self-Hosting
            </a>
            <a href="/dashboard" class="transition-colors hover:text-zinc-100">
              Console
            </a>
            <a
              href="https://github.com/AbdelilahOu/Juryrigg"
              target="_blank"
              rel="noreferrer"
              class="transition-colors hover:text-zinc-100"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </main>
  );
}
