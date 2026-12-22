import type { JSX } from "@solidjs/web";

export function ArchitectureDiagram(): JSX.Element {
  return (
    <div class="overflow-hidden rounded-none border border-[#27272a] bg-[#0c0c0f]">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#27272a] bg-[#111113] px-4 py-2.5 text-[11px]">
        <div class="flex items-center gap-2">
          <span aria-hidden="true" class="h-2 w-2 rounded-none bg-zinc-50" />
          <span class="font-semibold uppercase tracking-[0.08em] text-zinc-200">
            CLOUDFLARE EDGE TOPOLOGY // END-TO-END DATA FLOW
          </span>
        </div>
        <span class="text-[10px] uppercase tracking-[0.08em] text-zinc-500">
          ZERO EXTERNAL SERVERS · PRIVATE API SERVICE BINDING
        </span>
      </div>

      <div class="jr-grid-surface overflow-x-auto p-4 sm:p-6">
        <svg
          viewBox="0 0 960 330"
          class="mx-auto h-auto w-full min-w-[680px]"
          role="img"
          aria-label="Juryrigg Cloudflare edge architecture diagram showing webhooks flowing through apps/web over a private Service Binding to apps/server, IncidentWorkflow with Clef 2, Cloudflare Artifacts, Workers AI, Email approval, and isomorphic-git PR creation"
        >
          <defs>
            <marker
              id="jr-arrow-zinc"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#71717a" />
            </marker>
            <marker
              id="jr-arrow-emerald"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#34d399" />
            </marker>
            <marker
              id="jr-arrow-amber"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#fbbf24" />
            </marker>
          </defs>

          {/* Column 1: Event Sources */}
          <g>
            <text x="16" y="24" fill="#71717a" font-size="10" letter-spacing="0.08em">
              01 // SOURCES
            </text>

            <rect
              x="16"
              y="40"
              width="160"
              height="74"
              fill="#111113"
              stroke="#27272a"
              stroke-width="1.5"
            />
            <rect x="16" y="40" width="3" height="74" fill="#fafafa" />
            <text x="30" y="64" fill="#fafafa" font-size="12" font-weight="700">
              GitHub Webhooks
            </text>
            <text x="30" y="83" fill="#a1a1aa" font-size="9">
              check_run · workflow_run
            </text>
            <text x="30" y="99" fill="#71717a" font-size="9.5">
              pull_request · CI logs
            </text>

            <rect
              x="16"
              y="142"
              width="160"
              height="74"
              fill="#111113"
              stroke="#27272a"
              stroke-width="1.5"
            />
            <rect x="16" y="142" width="3" height="74" fill="#fafafa" />
            <text x="30" y="166" fill="#fafafa" font-size="12" font-weight="700">
              CF Logpush
            </text>
            <text x="30" y="185" fill="#a1a1aa" font-size="10">
              Workers 5xx &amp; exceptions
            </text>
            <text x="30" y="201" fill="#71717a" font-size="10">
              Pages runtime traces
            </text>

            <rect
              x="16"
              y="244"
              width="160"
              height="68"
              fill="#09090b"
              stroke="#27272a"
              stroke-dasharray="4 3"
              stroke-width="1.5"
            />
            <text x="30" y="268" fill="#d4d4d8" font-size="11" font-weight="700">
              Human Operator
            </text>
            <text x="30" y="286" fill="#71717a" font-size="10">
              Signed Email Approval
            </text>
            <text x="30" y="301" fill="#fbbf24" font-size="9">
              APPROVE / REJECT LINK
            </text>
          </g>

          {/* Animated Arrows: Sources -> Ingress */}
          <path
            d="M 176 77 L 222 77 L 222 108 L 240 108"
            fill="none"
            stroke="#34d399"
            stroke-width="1.5"
            class="jr-animate-flow"
            marker-end="url(#jr-arrow-emerald)"
          />
          <path
            d="M 176 179 L 222 179 L 222 138 L 240 138"
            fill="none"
            stroke="#34d399"
            stroke-width="1.5"
            class="jr-animate-flow"
            marker-end="url(#jr-arrow-emerald)"
          />
          <path
            d="M 176 278 L 240 278"
            fill="none"
            stroke="#fbbf24"
            stroke-width="1.5"
            class="jr-animate-flow"
            marker-end="url(#jr-arrow-amber)"
          />

          {/* Column 2: Edge Ingress & Private API Worker */}
          <g>
            <text x="244" y="24" fill="#71717a" font-size="10" letter-spacing="0.08em">
              02 // PRIVATE EDGE BOUNDARY
            </text>

            {/* Public Web Worker */}
            <rect
              x="244"
              y="40"
              width="188"
              height="108"
              fill="#111113"
              stroke="#3f3f46"
              stroke-width="1.5"
            />
            <text x="258" y="64" fill="#fafafa" font-size="12" font-weight="700">
              apps/web (Solid 2)
            </text>
            <text x="258" y="83" fill="#a1a1aa" font-size="10">
              SSR Console + Proxy
            </text>
            <text x="258" y="101" fill="#71717a" font-size="10">
              /webhooks/* · /approvals/*
            </text>
            <text x="258" y="117" fill="#71717a" font-size="10">
              /rpc/* · /api/auth/*
            </text>
            <rect
              x="258"
              y="126"
              width="156"
              height="14"
              fill="#09090b"
              stroke="#27272a"
              stroke-width="1"
            />
            <text x="336" y="136" text-anchor="middle" fill="#34d399" font-size="8.5">
              API SERVICE BINDING ↓
            </text>

            {/* Connector Web -> Server */}
            <line
              x1="338"
              y1="148"
              x2="338"
              y2="184"
              stroke="#34d399"
              stroke-width="1.5"
              class="jr-animate-flow"
              marker-end="url(#jr-arrow-emerald)"
            />

            {/* Private Server Worker */}
            <rect
              x="244"
              y="188"
              width="188"
              height="124"
              fill="#111113"
              stroke="#fafafa"
              stroke-width="1.5"
            />
            <text x="258" y="212" fill="#fafafa" font-size="12" font-weight="700">
              apps/server (Hono)
            </text>
            <text x="258" y="229" fill="#34d399" font-size="9.5">
              PRIVATE · workersDev: false
            </text>
            <text x="258" y="250" fill="#a1a1aa" font-size="10">
              • HMAC signature verify
            </text>
            <text x="258" y="267" fill="#a1a1aa" font-size="10">
              • KV + D1 fingerprint dedup
            </text>
            <text x="258" y="284" fill="#a1a1aa" font-size="10">
              • oRPC + Better Auth
            </text>
            <text x="258" y="301" fill="#71717a" font-size="9.5">
              Bindings: DB · DEDUP_KV
            </text>
          </g>

          {/* Arrow: Server -> Workflow */}
          <path
            d="M 432 238 L 482 238 L 482 176 L 502 176"
            fill="none"
            stroke="#34d399"
            stroke-width="1.5"
            class="jr-animate-flow"
            marker-end="url(#jr-arrow-emerald)"
          />

          {/* Column 3: Durable Cloudflare Workflow */}
          <g>
            <text x="506" y="24" fill="#71717a" font-size="10" letter-spacing="0.08em">
              03 // DURABLE WORKFLOW
            </text>

            <rect
              x="506"
              y="40"
              width="224"
              height="272"
              fill="#0c0c0f"
              stroke="#3f3f46"
              stroke-width="1.5"
            />
            <rect x="506" y="40" width="224" height="26" fill="#18181b" />
            <text x="518" y="57" fill="#fafafa" font-size="11" font-weight="700">
              IncidentWorkflow
            </text>
            <text x="718" y="57" text-anchor="end" fill="#71717a" font-size="9">
              DURABLE
            </text>

            {/* Step 0: Clef 2 */}
            <rect
              x="520"
              y="78"
              width="196"
              height="44"
              fill="#111113"
              stroke="#27272a"
              stroke-width="1"
            />
            <text x="530" y="96" fill="#fafafa" font-size="10.5" font-weight="700">
              0. Clef 2 Triage Gate
            </text>
            <text x="530" y="112" fill="#a1a1aa" font-size="9.5">
              code_bug vs config / transient
            </text>

            {/* Step 1: Artifacts Read */}
            <rect
              x="520"
              y="134"
              width="196"
              height="44"
              fill="#111113"
              stroke="#27272a"
              stroke-width="1"
            />
            <text x="530" y="152" fill="#fafafa" font-size="10.5" font-weight="700">
              1. Artifacts repo.readFile()
            </text>
            <text x="530" y="168" fill="#34d399" font-size="8.5">
              0.01 ops · monorepo path resolve
            </text>

            {/* Step 2: Workers AI */}
            <rect
              x="520"
              y="190"
              width="196"
              height="44"
              fill="#111113"
              stroke="#27272a"
              stroke-width="1"
            />
            <text x="530" y="208" fill="#fafafa" font-size="10.5" font-weight="700">
              2. Workers AI (2-Pass)
            </text>
            <text x="530" y="224" fill="#a1a1aa" font-size="9.5">
              Verify bug → Dry-run diff check
            </text>

            {/* Step 3: WaitForEvent */}
            <rect
              x="520"
              y="246"
              width="196"
              height="52"
              fill="#111113"
              stroke="#fbbf24"
              stroke-width="1.2"
            />
            <text x="530" y="265" fill="#fef3c7" font-size="10.5" font-weight="700">
              3. Email + waitForEvent()
            </text>
            <text x="530" y="281" fill="#fbbf24" font-size="9.5">
              0 ms CPU paused · 24h TTL
            </text>
            <text x="530" y="292" fill="#a1a1aa" font-size="8.5">
              Cloudflare Email Service
            </text>

            {/* Tiny down arrows inside workflow */}
            <line x1="618" y1="122" x2="618" y2="134" stroke="#52525b" stroke-width="1.2" />
            <line x1="618" y1="178" x2="618" y2="190" stroke="#52525b" stroke-width="1.2" />
            <line x1="618" y1="234" x2="618" y2="246" stroke="#52525b" stroke-width="1.2" />
          </g>

          {/* Arrow: Workflow -> Patch & Push */}
          <path
            d="M 730 272 L 758 272 L 758 140 L 774 140"
            fill="none"
            stroke="#34d399"
            stroke-width="1.5"
            class="jr-animate-flow"
            marker-end="url(#jr-arrow-emerald)"
          />

          {/* Column 4: Isolated Patching & Teardown */}
          <g>
            <text x="778" y="24" fill="#71717a" font-size="10" letter-spacing="0.08em">
              04 // POST-APPROVAL
            </text>

            <rect
              x="778"
              y="40"
              width="166"
              height="122"
              fill="#111113"
              stroke="#34d399"
              stroke-width="1.5"
            />
            <text x="790" y="64" fill="#fafafa" font-size="11.5" font-weight="700">
              Ephemeral Fork
            </text>
            <text x="790" y="82" fill="#34d399" font-size="9.5">
              1 short-lived token (0.2 ops)
            </text>
            <text x="790" y="102" fill="#a1a1aa" font-size="10">
              • Shallow depth: 1
            </text>
            <text x="790" y="119" fill="#a1a1aa" font-size="10">
              • isomorphic-git apply
            </text>
            <text x="790" y="136" fill="#a1a1aa" font-size="10">
              • 1 squashed commit
            </text>
            <text x="790" y="153" fill="#71717a" font-size="9.5">
              finally: delete fork
            </text>

            <line
              x1="861"
              y1="162"
              x2="861"
              y2="196"
              stroke="#34d399"
              stroke-width="1.5"
              class="jr-animate-flow"
              marker-end="url(#jr-arrow-emerald)"
            />

            <rect
              x="778"
              y="200"
              width="166"
              height="112"
              fill="#111113"
              stroke="#fafafa"
              stroke-width="1.5"
            />
            <text x="790" y="224" fill="#fafafa" font-size="11.5" font-weight="700">
              GitHub Pull Request
            </text>
            <text x="790" y="244" fill="#34d399" font-size="10">
              juryrigg/fix-* branch
            </text>
            <text x="790" y="264" fill="#a1a1aa" font-size="10">
              Opens PR or comments
            </text>
            <text x="790" y="280" fill="#a1a1aa" font-size="10">
              on failing PR thread.
            </text>
            <text x="790" y="300" fill="#fb7185" font-size="9.5" font-weight="700">
              NEVER PUSHES TO MAIN
            </text>
          </g>
        </svg>
      </div>

      {/* Bottom architectural legend */}
      <div class="grid gap-px border-t border-[#27272a] bg-[#27272a] text-[11px] sm:grid-cols-3">
        <div class="bg-[#09090b] px-4 py-3">
          <span class="font-bold text-zinc-100">Private API Worker</span>
          <p class="mt-0.5 text-zinc-400">
            <code class="text-zinc-300">apps/server</code> has no public domain or{" "}
            <code class="text-zinc-300">*.workers.dev</code> route—only reachable via Service
            Binding.
          </p>
        </div>
        <div class="bg-[#09090b] px-4 py-3">
          <span class="font-bold text-zinc-100">Zero Idle Compute</span>
          <p class="mt-0.5 text-zinc-400">
            Cloudflare Workflows hibernate via <code class="text-zinc-300">waitForEvent()</code> for
            up to 24h while waiting on human approval.
          </p>
        </div>
        <div class="bg-[#09090b] px-4 py-3">
          <span class="font-bold text-zinc-100">In-Worker Git Runtime</span>
          <p class="mt-0.5 text-zinc-400">
            <code class="text-zinc-300">isomorphic-git</code> applies diffs and pushes squashed fix
            branches with zero containers or VMs.
          </p>
        </div>
      </div>
    </div>
  );
}
