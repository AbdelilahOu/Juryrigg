import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Match, Switch } from "solid-js";

interface SimulationStep {
  id: number;
  code: string;
  label: string;
  service: string;
  latency: string;
  status: string;
}

const SIMULATION_STEPS: readonly SimulationStep[] = [
  {
    id: 0,
    code: "01",
    label: "Ingest",
    service: "WEBHOOKS + KV DEDUP",
    latency: "14ms",
    status: "HMAC VERIFIED",
  },
  {
    id: 1,
    code: "02",
    label: "Clef 2",
    service: "@cf/cloudflare/clef-2",
    latency: "110ms",
    status: "CODE_BUG · 0.96",
  },
  {
    id: 2,
    code: "03",
    label: "Diagnose",
    service: "ARTIFACTS + WORKERS AI",
    latency: "0.01 OPS",
    status: "DIFF VALIDATED",
  },
  {
    id: 3,
    code: "04",
    label: "Approve",
    service: "WORKFLOWS + EMAIL",
    latency: "0ms IDLE",
    status: "PR #142 OPENED",
  },
];

export function HeroPipelineVisual(): JSX.Element {
  const [activeStep, setActiveStep] = createSignal(2);
  const [isAutoPlaying, setIsAutoPlaying] = createSignal(true);

  createEffect(
    () => isAutoPlaying(),
    (autoPlaying) => {
      if (!autoPlaying || typeof window === "undefined") {
        return;
      }

      const prefersReduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (prefersReduced) {
        setIsAutoPlaying(false);
        return;
      }

      const timer = setInterval(() => {
        setActiveStep((prev) => (prev + 1) % SIMULATION_STEPS.length);
      }, 4200);

      return () => clearInterval(timer);
    },
  );

  const currentStep = () => SIMULATION_STEPS[activeStep()] ?? SIMULATION_STEPS[0]!;

  const selectStep = (id: number) => {
    setIsAutoPlaying(false);
    setActiveStep(id);
  };

  return (
    <div
      class="relative overflow-hidden rounded-none border border-[#27272a] bg-[#0c0c0f] font-mono"
      aria-label="Interactive Juryrigg edge auto-fix pipeline simulation"
    >
      {/* Subtle animated vertical scan shimmer */}
      <div
        aria-hidden="true"
        class="jr-animate-scan pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-transparent via-zinc-50/[0.03] to-transparent"
      />

      {/* Top console chrome */}
      <div class="flex items-center justify-between gap-2 border-b border-[#27272a] bg-[#111113] px-4 py-2.5">
        <div class="flex items-center gap-2">
          <span aria-hidden="true" class="jr-animate-beacon h-2 w-2 rounded-none bg-emerald-400" />
          <span class="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-200">
            INCIDENT_WORKFLOW // LIVE TRACE
          </span>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsAutoPlaying((prev) => !prev)}
            class="cursor-pointer rounded-none border border-[#27272a] bg-[#09090b] px-2 py-0.5 text-[10px] uppercase tracking-[0.08em] text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-100"
          >
            {isAutoPlaying() ? "AUTO ●" : "PAUSED ○"}
          </button>
          <span class="rounded-none border border-[#27272a] bg-[#09090b] px-2 py-0.5 text-[10px] text-zinc-400">
            inc-409
          </span>
        </div>
      </div>

      {/* Animated SVG Signal Rail */}
      <div class="border-b border-[#27272a] bg-[#09090b] px-4 py-3">
        <svg
          viewBox="0 0 520 56"
          class="h-12 w-full"
          role="img"
          aria-label="Animated pipeline progress from ingest to pull request"
        >
          {/* Base connectors */}
          <line x1="56" y1="22" x2="188" y2="22" stroke="#27272a" stroke-width="1.5" />
          <line x1="188" y1="22" x2="328" y2="22" stroke="#27272a" stroke-width="1.5" />
          <line x1="328" y1="22" x2="464" y2="22" stroke="#27272a" stroke-width="1.5" />

          {/* Active animated flow connectors */}
          <line
            x1="56"
            y1="22"
            x2="188"
            y2="22"
            stroke={activeStep() >= 1 ? "#34d399" : "#52525b"}
            stroke-width="1.5"
            class={activeStep() >= 0 ? "jr-animate-flow" : ""}
          />
          <line
            x1="188"
            y1="22"
            x2="328"
            y2="22"
            stroke={activeStep() >= 2 ? "#34d399" : "#27272a"}
            stroke-width="1.5"
            class={activeStep() >= 1 ? "jr-animate-flow" : ""}
          />
          <line
            x1="328"
            y1="22"
            x2="464"
            y2="22"
            stroke={activeStep() >= 3 ? "#34d399" : "#27272a"}
            stroke-width="1.5"
            class={activeStep() >= 2 ? "jr-animate-flow" : ""}
          />

          {/* 4 Nodes */}
          {[
            { x: 56, idx: 0, label: "INGEST" },
            { x: 188, idx: 1, label: "CLEF 2" },
            { x: 328, idx: 2, label: "DIFF AI" },
            { x: 464, idx: 3, label: "APPROVE" },
          ].map((node) => {
            const isCurrent = () => activeStep() === node.idx;
            const isPast = () => activeStep() > node.idx;
            return (
              <g>
                <rect
                  x={node.x - 10}
                  y="12"
                  width="20"
                  height="20"
                  fill={isCurrent() ? "#fafafa" : isPast() ? "#064e3b" : "#111113"}
                  stroke={isCurrent() ? "#fafafa" : isPast() ? "#34d399" : "#3f3f46"}
                  stroke-width="1.5"
                />
                <rect
                  x={node.x - 3}
                  y="19"
                  width="6"
                  height="6"
                  fill={isCurrent() ? "#09090b" : isPast() ? "#34d399" : "#52525b"}
                />
                <text
                  x={node.x}
                  y="49"
                  text-anchor="middle"
                  fill={isCurrent() ? "#fafafa" : isPast() ? "#a1a1aa" : "#71717a"}
                  font-size="9"
                  font-weight={isCurrent() ? "700" : "500"}
                  letter-spacing="0.08em"
                >
                  {node.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Stage selector tabs */}
      <div
        role="tablist"
        aria-label="Inspect pipeline stage"
        class="grid grid-cols-4 border-b border-[#27272a] bg-[#111113]"
      >
        <For each={SIMULATION_STEPS}>
          {(step) => {
            const selected = () => activeStep() === step.id;
            return (
              <button
                type="button"
                role="tab"
                aria-selected={selected() ? "true" : "false"}
                onClick={() => selectStep(step.id)}
                class={`cursor-pointer border-r border-[#27272a] px-2 py-2 text-left transition-colors last:border-r-0 ${
                  selected()
                    ? "bg-zinc-50 text-zinc-950"
                    : "bg-[#111113] text-zinc-400 hover:bg-[#18181b] hover:text-zinc-100"
                }`}
              >
                <div class="text-[10px] font-bold opacity-70">{step.code}</div>
                <div class="truncate text-[11px] font-bold">{step.label}</div>
              </button>
            );
          }}
        </For>
      </div>

      {/* Active stage metadata bar */}
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#27272a] bg-[#09090b] px-4 py-2 text-[10px] uppercase tracking-[0.06em]">
        <span class="text-zinc-400">{currentStep().service}</span>
        <div class="flex items-center gap-2">
          <span class="border border-[#27272a] bg-[#111113] px-1.5 py-0.5 text-zinc-300">
            {currentStep().latency}
          </span>
          <span class="border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-semibold text-emerald-300">
            {currentStep().status}
          </span>
        </div>
      </div>

      {/* Active stage detail panel */}
      <div class="min-h-[238px] p-4 text-xs">
        <Switch>
          <Match when={activeStep() === 0}>
            <div class="jr-animate-fade-up space-y-3">
              <div class="flex items-center justify-between text-[11px] text-zinc-500">
                <span>POST /webhooks/github → API Service Binding</span>
                <span class="text-emerald-400">200 OK</span>
              </div>
              <div class="space-y-1.5 border border-[#27272a] bg-[#09090b] p-3 text-[11px]">
                <p class="text-zinc-400">
                  <span class="text-zinc-600">event:</span>{" "}
                  <span class="text-zinc-100">check_run.completed (conclusion: failure)</span>
                </p>
                <p class="text-zinc-400">
                  <span class="text-zinc-600">repo:</span>{" "}
                  <span class="text-zinc-100">acme/checkout-worker @ 9c4e1a2</span>
                </p>
                <p class="text-zinc-400">
                  <span class="text-zinc-600">error:</span>{" "}
                  <span class="text-rose-300">
                    TypeError: Cannot read properties of undefined (reading &apos;reduce&apos;)
                  </span>
                </p>
                <p class="text-zinc-400">
                  <span class="text-zinc-600">kv_dedup:</span>{" "}
                  <span class="text-emerald-300">sha256:8f2c...b109 → MISS (new incident)</span>
                </p>
              </div>
              <div class="flex items-center justify-between border border-[#27272a] bg-[#111113] px-3 py-2 text-[11px]">
                <span class="text-zinc-400">
                  Spawned <span class="text-zinc-100">IncidentWorkflow</span>
                </span>
                <span class="text-zinc-300">
                  Fetching failed job logs<span class="jr-animate-caret">_</span>
                </span>
              </div>
            </div>
          </Match>

          <Match when={activeStep() === 1}>
            <div class="jr-animate-fade-up space-y-3">
              <div class="flex items-center justify-between text-[11px] text-zinc-500">
                <span>PASS 0 // CLEF 2 DECISION GATE</span>
                <span class="text-emerald-400">PROCEED TO ARTIFACTS</span>
              </div>

              <div class="space-y-2 border border-[#27272a] bg-[#09090b] p-3">
                {[
                  { label: "code_bug", score: 96, active: true },
                  { label: "setup_or_config", score: 3, active: false },
                  { label: "transient_external", score: 1, active: false },
                ].map((row) => (
                  <div class="space-y-1">
                    <div class="flex justify-between text-[11px]">
                      <span class={row.active ? "font-bold text-zinc-100" : "text-zinc-500"}>
                        {row.label}
                      </span>
                      <span class={row.active ? "text-emerald-300" : "text-zinc-600"}>
                        0.{String(row.score).padStart(2, "0")}
                      </span>
                    </div>
                    <div class="h-1.5 w-full bg-[#18181b]">
                      <div
                        class={`jr-animate-bar h-full ${row.active ? "bg-emerald-400" : "bg-zinc-700"}`}
                        style={{ width: `${row.score}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <p class="text-[11px] leading-relaxed text-zinc-400">
                Clef 2 filters out flaky CI runners, network timeouts, and missing secrets before
                Juryrigg spends a single Artifacts operation or generative AI call.
              </p>
            </div>
          </Match>

          <Match when={activeStep() === 2}>
            <div class="jr-animate-fade-up space-y-2.5">
              <div class="flex items-center justify-between text-[11px] text-zinc-500">
                <span>repo.readFile(&quot;apps/api/src/checkout.ts&quot;)</span>
                <span class="text-emerald-300">DRY-RUN VALIDATED ✓</span>
              </div>

              <div class="overflow-hidden border border-[#27272a] bg-[#09090b] text-[11px] leading-relaxed">
                <div class="border-b border-[#27272a] bg-[#111113] px-3 py-1 text-[10px] text-zinc-400">
                  @@ -41,4 +41,5 @@ export function calcSubtotal(cart?: Cart)
                </div>
                <div class="px-3 py-2 font-mono">
                  <div class="text-zinc-500">{"  export function calcSubtotal(cart?: Cart) {"}</div>
                  <div class="-mx-3 bg-rose-500/15 px-3 text-rose-300">
                    {"-   return cart.items.reduce((sum, i) => sum + i.cents, 0);"}
                  </div>
                  <div class="-mx-3 bg-emerald-500/15 px-3 text-emerald-300">
                    {"+   const items = cart?.items ?? [];"}
                  </div>
                  <div class="-mx-3 bg-emerald-500/15 px-3 text-emerald-300">
                    {"+   return items.reduce((sum, i) => sum + i.cents, 0);"}
                  </div>
                  <div class="text-zinc-500">{"  }"}</div>
                </div>
              </div>

              <div class="flex items-center justify-between text-[10px] uppercase tracking-[0.06em] text-zinc-500">
                <span>@cf/qwen/qwen2.5-coder-32b-instruct</span>
                <span>1 file read · 0.01 ops</span>
              </div>
            </div>
          </Match>

          <Match when={activeStep() === 3}>
            <div class="jr-animate-fade-up space-y-3">
              <div class="flex items-center justify-between text-[11px] text-zinc-500">
                <span>step.waitForEvent(&quot;human-approval&quot;)</span>
                <span class="text-amber-300">SIGNED SINGLE-USE TOKEN</span>
              </div>

              <div class="space-y-2.5 border border-[#27272a] bg-[#09090b] p-3">
                <div class="flex items-center justify-between">
                  <span class="text-[11px] font-bold text-zinc-100">
                    Approval Email → oncall@team.dev
                  </span>
                  <span class="border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    APPROVED
                  </span>
                </div>
                <p class="text-[11px] text-zinc-400">
                  Minted 1 short-lived Artifacts write token (0.2 ops) → shallow fork → applied
                  patch with <span class="text-zinc-200">isomorphic-git</span>.
                </p>
                <div class="flex flex-wrap items-center gap-2 pt-0.5 text-[10px]">
                  <span class="border border-zinc-700 bg-[#111113] px-2 py-0.5 text-zinc-200">
                    branch: juryrigg/fix-inc-409
                  </span>
                  <span class="border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                    PR #142 opened
                  </span>
                  <span class="border border-zinc-800 bg-[#111113] px-2 py-0.5 text-zinc-400">
                    ephemeral fork deleted
                  </span>
                </div>
              </div>

              <div class="flex items-center justify-between text-[11px] text-zinc-500">
                <span>Protected base branch (main): untouched</span>
                <span class="text-zinc-200">0 autonomous merges</span>
              </div>
            </div>
          </Match>
        </Switch>
      </div>
    </div>
  );
}
