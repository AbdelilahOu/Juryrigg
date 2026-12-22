import type { JSX } from "@solidjs/web";

export function SelfHostingTopologySvg(): JSX.Element {
  return (
    <div class="overflow-hidden rounded-none border border-[#27272a] bg-[#0c0c0f]">
      <div class="flex items-center justify-between border-b border-[#27272a] bg-[#111113] px-4 py-2 text-[11px]">
        <span class="font-semibold uppercase tracking-[0.08em] text-zinc-200">
          SELF-HOSTED DEPLOYMENT TOPOLOGY
        </span>
        <span class="text-[10px] uppercase tracking-[0.08em] text-zinc-500">
          CLOUDFLARE + GITHUB ONLY
        </span>
      </div>
      <div class="jr-dot-surface overflow-x-auto p-4 sm:p-5">
        <svg
          viewBox="0 0 860 230"
          class="mx-auto h-auto w-full min-w-[620px]"
          role="img"
          aria-label="Self-hosting topology showing a GitHub account connected via GITHUB_TOKEN and Webhooks to a Cloudflare account provisioned by Alchemy 2"
        >
          {/* GitHub Account Box */}
          <rect
            x="16"
            y="24"
            width="232"
            height="182"
            fill="#111113"
            stroke="#3f3f46"
            stroke-width="1.5"
          />
          <rect x="16" y="24" width="232" height="28" fill="#18181b" />
          <text x="28" y="42" fill="#fafafa" font-size="11" font-weight="700">
            YOUR GITHUB ACCOUNT
          </text>
          <text x="28" y="74" fill="#fafafa" font-size="10.5" font-weight="700">
            1. Personal Access Token
          </text>
          <text x="28" y="90" fill="#a1a1aa" font-size="9.5">
            GITHUB_TOKEN lists repos,
          </text>
          <text x="28" y="104" fill="#a1a1aa" font-size="9.5">
            fetches CI logs &amp; opens PRs.
          </text>
          <line x1="28" y1="120" x2="236" y2="120" stroke="#27272a" stroke-width="1" />
          <text x="28" y="142" fill="#fafafa" font-size="10.5" font-weight="700">
            2. Repo Webhooks
          </text>
          <text x="28" y="158" fill="#a1a1aa" font-size="9.5">
            check_run · workflow_run · PR
          </text>
          <text x="28" y="174" fill="#34d399" font-size="9">
            HMAC signed → /webhooks/github
          </text>
          <text x="28" y="192" fill="#71717a" font-size="9">
            Protected main branch stays locked
          </text>

          {/* Bidirectional animated connectors */}
          <path
            d="M 248 86 L 340 86"
            fill="none"
            stroke="#34d399"
            stroke-width="1.5"
            class="jr-animate-flow"
          />
          <text
            x="294"
            y="76"
            text-anchor="middle"
            fill="#34d399"
            font-size="8.5"
            font-weight="700"
          >
            GITHUB_TOKEN
          </text>

          <path
            d="M 248 154 L 340 154"
            fill="none"
            stroke="#fbbf24"
            stroke-width="1.5"
            class="jr-animate-flow-reverse"
          />
          <text
            x="294"
            y="144"
            text-anchor="middle"
            fill="#fbbf24"
            font-size="8.5"
            font-weight="700"
          >
            WEBHOOKS
          </text>

          {/* Cloudflare Account Box */}
          <rect
            x="342"
            y="24"
            width="502"
            height="182"
            fill="#0c0c0f"
            stroke="#fafafa"
            stroke-width="1.5"
          />
          <rect x="342" y="24" width="502" height="28" fill="#18181b" />
          <text x="356" y="42" fill="#fafafa" font-size="11" font-weight="700">
            YOUR CLOUDFLARE ACCOUNT (PROVISIONED BY ALCHEMY 2)
          </text>

          {/* Left column inside CF */}
          <rect
            x="358"
            y="66"
            width="166"
            height="58"
            fill="#111113"
            stroke="#3f3f46"
            stroke-width="1"
          />
          <text x="368" y="86" fill="#fafafa" font-size="10.5" font-weight="700">
            apps/web
          </text>
          <text x="368" y="102" fill="#a1a1aa" font-size="9">
            Custom domain
          </text>
          <text x="368" y="115" fill="#71717a" font-size="8.5">
            Solid 2 SSR + Proxy
          </text>

          <rect
            x="358"
            y="136"
            width="166"
            height="56"
            fill="#111113"
            stroke="#34d399"
            stroke-width="1"
          />
          <text x="368" y="156" fill="#fafafa" font-size="10.5" font-weight="700">
            apps/server
          </text>
          <text x="368" y="172" fill="#34d399" font-size="8.5">
            Private Service Binding
          </text>
          <text x="368" y="185" fill="#71717a" font-size="8.5">
            Hono · oRPC · Better Auth
          </text>

          {/* Vertical connector web -> server */}
          <line x1="441" y1="124" x2="441" y2="136" stroke="#34d399" stroke-width="1.5" />

          {/* Right 2x2 grid of CF bindings */}
          <rect
            x="538"
            y="66"
            width="140"
            height="58"
            fill="#111113"
            stroke="#27272a"
            stroke-width="1"
          />
          <text x="548" y="86" fill="#fafafa" font-size="10" font-weight="700">
            D1 + KV
          </text>
          <text x="548" y="102" fill="#a1a1aa" font-size="8.5">
            DB &amp; DEDUP_KV
          </text>
          <text x="548" y="115" fill="#71717a" font-size="8.5">
            Incidents &amp; dedup
          </text>

          <rect
            x="690"
            y="66"
            width="140"
            height="58"
            fill="#111113"
            stroke="#27272a"
            stroke-width="1"
          />
          <text x="700" y="86" fill="#fafafa" font-size="10" font-weight="700">
            Workflows
          </text>
          <text x="700" y="102" fill="#a1a1aa" font-size="8.5">
            IncidentWorkflow
          </text>
          <text x="700" y="115" fill="#71717a" font-size="8.5">
            Durable waitForEvent
          </text>

          <rect
            x="538"
            y="136"
            width="140"
            height="56"
            fill="#111113"
            stroke="#27272a"
            stroke-width="1"
          />
          <text x="548" y="156" fill="#fafafa" font-size="10" font-weight="700">
            Artifacts + AI
          </text>
          <text x="548" y="172" fill="#a1a1aa" font-size="8.5">
            Clef 2 + Qwen 2.5
          </text>
          <text x="548" y="185" fill="#71717a" font-size="8.5">
            readFile + shallow fork
          </text>

          <rect
            x="690"
            y="136"
            width="140"
            height="56"
            fill="#111113"
            stroke="#27272a"
            stroke-width="1"
          />
          <text x="700" y="156" fill="#fafafa" font-size="10" font-weight="700">
            Email Service
          </text>
          <text x="700" y="172" fill="#a1a1aa" font-size="8.5">
            Signed approval links
          </text>
          <text x="700" y="185" fill="#71717a" font-size="8.5">
            Verified sender domain
          </text>
        </svg>
      </div>
    </div>
  );
}

export function ApprovalSequenceSvg(): JSX.Element {
  return (
    <div class="overflow-hidden rounded-none border border-[#27272a] bg-[#0c0c0f]">
      <div class="flex items-center justify-between border-b border-[#27272a] bg-[#111113] px-4 py-2 text-[11px]">
        <span class="font-semibold uppercase tracking-[0.08em] text-zinc-200">
          HUMAN-IN-THE-LOOP APPROVAL GATE
        </span>
        <span class="text-[10px] uppercase tracking-[0.08em] text-amber-300">
          24H DURABLE PAUSE · ZERO IDLE CPU
        </span>
      </div>
      <div class="overflow-x-auto p-4 sm:p-5">
        <svg
          viewBox="0 0 820 150"
          class="mx-auto h-auto w-full min-w-[600px]"
          role="img"
          aria-label="Approval gate flow: dry-run diff validated, signed email sent, workflow paused at 0ms CPU, human approves, ephemeral fork applies patch and opens PR"
        >
          {[
            {
              x: 14,
              title: "1. Dry-Run Diff",
              sub1: "In-memory apply",
              sub2: "1 retry on mismatch",
              accent: "#fafafa",
            },
            {
              x: 174,
              title: "2. Email Sent",
              sub1: "HMAC single-use",
              sub2: "KV nonce stored",
              accent: "#fbbf24",
            },
            {
              x: 334,
              title: "3. waitForEvent",
              sub1: "0 ms idle CPU",
              sub2: "24 hour timeout",
              accent: "#fbbf24",
            },
            {
              x: 494,
              title: "4. Shallow Fork",
              sub1: "0.2 ops token",
              sub2: "isomorphic-git",
              accent: "#34d399",
            },
            {
              x: 654,
              title: "5. PR + Teardown",
              sub1: "juryrigg/fix-*",
              sub2: "Fork deleted",
              accent: "#34d399",
            },
          ].map((box, idx) => (
            <g>
              <rect
                x={box.x}
                y="28"
                width="144"
                height="92"
                fill="#111113"
                stroke={box.accent}
                stroke-width="1.2"
              />
              <text x={box.x + 12} y="54" fill="#fafafa" font-size="10.5" font-weight="700">
                {box.title}
              </text>
              <text x={box.x + 12} y="78" fill="#a1a1aa" font-size="9.5">
                {box.sub1}
              </text>
              <text x={box.x + 12} y="96" fill="#71717a" font-size="9">
                {box.sub2}
              </text>
              {idx < 4 ? (
                <line
                  x1={box.x + 144}
                  y1="74"
                  x2={box.x + 160}
                  y2="74"
                  stroke={idx >= 2 ? "#34d399" : "#fbbf24"}
                  stroke-width="1.5"
                  class="jr-animate-flow"
                />
              ) : null}
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}
