import type { JSX } from "@solidjs/web";

export function FeatureVisuals(): JSX.Element {
  return (
    <div class="grid gap-5 lg:grid-cols-3">
      {/* Visual 1: Zero Autonomous Merges */}
      <article class="flex flex-col justify-between overflow-hidden rounded-none border border-[#27272a] bg-[#111113] transition-colors hover:border-[#3f3f46]">
        <div class="border-b border-[#27272a] bg-[#09090b] p-4">
          <svg
            viewBox="0 0 320 150"
            class="h-36 w-full"
            role="img"
            aria-label="Branch protection schematic showing direct pushes to main blocked and human-approved patches routed to a juryrigg/fix branch"
          >
            {/* Main branch rail (protected) */}
            <line x1="20" y1="36" x2="300" y2="36" stroke="#3f3f46" stroke-width="2" />
            <rect
              x="20"
              y="12"
              width="62"
              height="18"
              fill="#111113"
              stroke="#3f3f46"
              stroke-width="1"
            />
            <text
              x="51"
              y="24"
              text-anchor="middle"
              fill="#a1a1aa"
              font-size="9.5"
              font-weight="700"
            >
              main
            </text>

            {/* Blocked direct push */}
            <path
              d="M 110 100 L 110 44"
              fill="none"
              stroke="#fb7185"
              stroke-width="1.5"
              stroke-dasharray="3 3"
            />
            <rect
              x="98"
              y="26"
              width="24"
              height="20"
              fill="#4c0519"
              stroke="#fb7185"
              stroke-width="1.5"
            />
            <path d="M 105 31 L 115 41 M 115 31 L 105 41" stroke="#fb7185" stroke-width="1.8" />
            <text x="130" y="30" fill="#fb7185" font-size="8.5" font-weight="700">
              BLOCKED
            </text>
            <text x="130" y="52" fill="#71717a" font-size="8.5">
              Zero direct push
            </text>

            {/* Human approval gate & fix branch */}
            <rect
              x="20"
              y="88"
              width="104"
              height="38"
              fill="#111113"
              stroke="#fbbf24"
              stroke-width="1.2"
            />
            <text
              x="72"
              y="104"
              text-anchor="middle"
              fill="#fef3c7"
              font-size="9"
              font-weight="700"
            >
              HUMAN GATE
            </text>
            <text x="72" y="118" text-anchor="middle" fill="#fbbf24" font-size="8">
              HMAC single-use
            </text>

            <path
              d="M 124 107 L 194 107"
              fill="none"
              stroke="#34d399"
              stroke-width="1.5"
              class="jr-animate-flow"
            />

            <rect
              x="196"
              y="84"
              width="106"
              height="46"
              fill="#052e16"
              stroke="#34d399"
              stroke-width="1.5"
            />
            <text
              x="249"
              y="102"
              text-anchor="middle"
              fill="#fafafa"
              font-size="9.5"
              font-weight="700"
            >
              juryrigg/fix-*
            </text>
            <text x="249" y="119" text-anchor="middle" fill="#34d399" font-size="8.5">
              Pull Request Only
            </text>
          </svg>
        </div>

        <div class="space-y-2 p-5">
          <p class="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
            SAFETY INVARIANT // 01
          </p>
          <h3 class="text-sm font-bold tracking-tight text-[#fafafa]">Zero autonomous merges</h3>
          <p class="text-xs leading-relaxed text-[#a1a1aa]">
            Every repository mutation is gated behind a signed, single-use human approval link.
            Juryrigg refuses to push to <code class="text-zinc-200">main</code> or{" "}
            <code class="text-zinc-200">master</code> and only opens reviewable pull requests.
          </p>
        </div>
      </article>

      {/* Visual 2: Artifacts Free-Tier Discipline */}
      <article class="flex flex-col justify-between overflow-hidden rounded-none border border-[#27272a] bg-[#111113] transition-colors hover:border-[#3f3f46]">
        <div class="border-b border-[#27272a] bg-[#09090b] p-4">
          <svg
            viewBox="0 0 320 150"
            class="h-36 w-full"
            role="img"
            aria-label="Cloudflare Artifacts operation budget visual comparing 0.01 ops file reads against 0.2 ops post-approval shallow forks and immediate teardown"
          >
            <text x="16" y="20" fill="#71717a" font-size="9" letter-spacing="0.06em">
              ARTIFACTS QUOTA LEDGER (1,000 OPS/DAY)
            </text>

            {/* Row 1: readFile */}
            <text x="16" y="46" fill="#fafafa" font-size="10" font-weight="700">
              repo.readFile()
            </text>
            <text x="304" y="46" text-anchor="end" fill="#34d399" font-size="10" font-weight="700">
              0.01 ops
            </text>
            <rect x="16" y="54" width="288" height="8" fill="#18181b" />
            <rect x="16" y="54" width="18" height="8" fill="#34d399" class="jr-animate-bar" />

            {/* Row 2: Write Token + Shallow Fork */}
            <text x="16" y="84" fill="#fafafa" font-size="10" font-weight="700">
              post-approval fork + token
            </text>
            <text x="304" y="84" text-anchor="end" fill="#fbbf24" font-size="10" font-weight="700">
              0.20 ops
            </text>
            <rect x="16" y="92" width="288" height="8" fill="#18181b" />
            <rect x="16" y="92" width="66" height="8" fill="#fbbf24" class="jr-animate-bar" />

            {/* Row 3: Retained Storage */}
            <text x="16" y="122" fill="#a1a1aa" font-size="10">
              ephemeral storage retained
            </text>
            <text x="304" y="122" text-anchor="end" fill="#fafafa" font-size="10" font-weight="700">
              0 MB (deleted)
            </text>
            <rect
              x="16"
              y="130"
              width="288"
              height="8"
              fill="#09090b"
              stroke="#27272a"
              stroke-dasharray="3 3"
              stroke-width="1"
            />
          </svg>
        </div>

        <div class="space-y-2 p-5">
          <p class="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
            FREE-TIER DISCIPLINE // 02
          </p>
          <h3 class="text-sm font-bold tracking-tight text-[#fafafa]">
            Disciplined file reads &amp; instant teardown
          </h3>
          <p class="text-xs leading-relaxed text-[#a1a1aa]">
            Diagnosis uses targeted <code class="text-zinc-200">repo.readFile()</code> lookups (0.01
            ops) without cloning. Shallow forks are only created after approval and deleted in{" "}
            <code class="text-zinc-200">finally</code>.
          </p>
        </div>
      </article>

      {/* Visual 3: Noise-Proof Triage Funnel */}
      <article class="flex flex-col justify-between overflow-hidden rounded-none border border-[#27272a] bg-[#111113] transition-colors hover:border-[#3f3f46]">
        <div class="border-b border-[#27272a] bg-[#09090b] p-4">
          <svg
            viewBox="0 0 320 150"
            class="h-36 w-full"
            role="img"
            aria-label="Alert deduplication and Clef 2 triage funnel collapsing 500 noisy events into 1 actionable code bug"
          >
            {/* Incoming noisy stream */}
            <rect
              x="14"
              y="20"
              width="76"
              height="108"
              fill="#111113"
              stroke="#27272a"
              stroke-width="1.2"
            />
            <text x="52" y="42" text-anchor="middle" fill="#a1a1aa" font-size="9" font-weight="700">
              LOG SPIKE
            </text>
            <text
              x="52"
              y="64"
              text-anchor="middle"
              fill="#fafafa"
              font-size="16"
              font-weight="700"
            >
              500×
            </text>
            <text x="52" y="84" text-anchor="middle" fill="#71717a" font-size="8.5">
              5xx alerts
            </text>
            <text x="52" y="99" text-anchor="middle" fill="#71717a" font-size="8.5">
              + CI retries
            </text>
            <text x="52" y="114" text-anchor="middle" fill="#71717a" font-size="8.5">
              + blips
            </text>

            {/* Funnel lines */}
            <path
              d="M 90 42 L 132 58"
              stroke="#52525b"
              stroke-width="1.2"
              class="jr-animate-flow-slow"
            />
            <path
              d="M 90 74 L 132 74"
              stroke="#34d399"
              stroke-width="1.5"
              class="jr-animate-flow"
            />
            <path
              d="M 90 106 L 132 90"
              stroke="#52525b"
              stroke-width="1.2"
              class="jr-animate-flow-slow"
            />

            {/* Middle Gate: KV Dedup + Clef 2 */}
            <rect
              x="132"
              y="38"
              width="76"
              height="72"
              fill="#111113"
              stroke="#fafafa"
              stroke-width="1.3"
            />
            <text
              x="170"
              y="60"
              text-anchor="middle"
              fill="#fafafa"
              font-size="9"
              font-weight="700"
            >
              KV + CLEF 2
            </text>
            <text x="170" y="76" text-anchor="middle" fill="#a1a1aa" font-size="8">
              Fingerprint
            </text>
            <text x="170" y="90" text-anchor="middle" fill="#a1a1aa" font-size="8">
              &amp; Classify
            </text>

            {/* Output: 1 real bug + dismissed */}
            <path
              d="M 208 62 L 236 46"
              stroke="#34d399"
              stroke-width="1.5"
              class="jr-animate-flow"
            />
            <path
              d="M 208 88 L 236 106"
              stroke="#3f3f46"
              stroke-width="1.2"
              stroke-dasharray="3 3"
            />

            <rect
              x="236"
              y="26"
              width="70"
              height="40"
              fill="#052e16"
              stroke="#34d399"
              stroke-width="1.3"
            />
            <text
              x="271"
              y="44"
              text-anchor="middle"
              fill="#fafafa"
              font-size="10"
              font-weight="700"
            >
              1 BUG
            </text>
            <text x="271" y="58" text-anchor="middle" fill="#34d399" font-size="8">
              Patchable
            </text>

            <rect
              x="236"
              y="86"
              width="70"
              height="38"
              fill="#09090b"
              stroke="#27272a"
              stroke-width="1"
            />
            <text x="271" y="103" text-anchor="middle" fill="#71717a" font-size="9">
              499 NOISE
            </text>
            <text x="271" y="116" text-anchor="middle" fill="#52525b" font-size="8">
              Dismissed
            </text>
          </svg>
        </div>

        <div class="space-y-2 p-5">
          <p class="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
            ALERT FATIGUE PROTECTION // 03
          </p>
          <h3 class="text-sm font-bold tracking-tight text-[#fafafa]">
            Fingerprint dedup &amp; Clef 2 triage
          </h3>
          <p class="text-xs leading-relaxed text-[#a1a1aa]">
            Traffic spikes collapse into a single deduplicated incident in KV/D1, while Clef 2
            dismisses transient outages and config errors before any code model runs.
          </p>
        </div>
      </article>
    </div>
  );
}
