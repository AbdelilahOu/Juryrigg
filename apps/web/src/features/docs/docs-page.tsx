import type { JSX } from "@solidjs/web";
import { For } from "solid-js";

import { Button } from "~/components/ui";
import { CodeBlock } from "./code-block";
import { ApprovalSequenceSvg, SelfHostingTopologySvg } from "./docs-diagrams";

interface TocItem {
  id: string;
  label: string;
  tag: string;
}

const TOC_ITEMS: readonly TocItem[] = [
  { id: "overview", label: "Overview", tag: "01" },
  { id: "how-it-works", label: "How It Works", tag: "02" },
  { id: "safety-quotas", label: "Safety & Quotas", tag: "03" },
  { id: "self-hosting", label: "Self-Hosting Guide", tag: "04" },
  { id: "env-reference", label: "Environment Reference", tag: "05" },
];

const PIPELINE_STEPS = [
  {
    step: "01",
    title: "Webhook Ingestion & Deduplication",
    layer: "apps/web → API Service Binding → apps/server",
    body: "GitHub webhooks (check_run, workflow_run, pull_request) and Cloudflare Logpush runtime alerts hit apps/web and are proxied over a private Cloudflare Service Binding (API) to apps/server. Payloads are HMAC-verified, normalized, fingerprinted by stack trace, and deduplicated in KV and D1 so traffic spikes never trigger redundant AI runs.",
  },
  {
    step: "02",
    title: "Durable Orchestration & CI Log Extraction",
    layer: "Cloudflare Workflows (IncidentWorkflow)",
    body: "Each unique incident launches a durable IncidentWorkflow instance. For failed GitHub Actions check runs, Juryrigg fetches the failed job logs via GITHUB_TOKEN and extracts the relevant error window around the failure marker—stripping ANSI codes and post-checkout cleanup noise.",
  },
  {
    step: "03",
    title: "Pass 0 Triage Gate",
    layer: "Clef 2 (@cf/cloudflare/clef-2)",
    body: "Clef 2 classifies every incident into code_bug, setup_or_config, transient_external, or not_actionable and scores is_patchable_in_code. Flaky network blips or missing environment secrets are dismissed immediately without spending Artifacts reads or generative tokens.",
  },
  {
    step: "04",
    title: "Read-Only Source Inspection",
    layer: "Cloudflare Artifacts (0.01 ops/read)",
    body: "When Clef 2 flags a patchable code bug, Juryrigg imports the repository into Cloudflare Artifacts on demand, resolves monorepo package-relative paths via the Git Trees API, and reads only the files referenced by the stack trace or CI log using repo.readFile().",
  },
  {
    step: "05",
    title: "Two-Pass Diagnosis & Dry-Run Diff Validation",
    layer: "Workers AI (@cf/qwen/qwen2.5-coder-32b-instruct)",
    body: "Pass 1 verifies the root cause against the actual source files. Pass 2 drafts a minimal unified diff with verbatim context lines. Every generated diff is dry-run applied in memory before sending any email—with one automatic corrective retry if a hunk does not match cleanly.",
  },
  {
    step: "06",
    title: "Human-in-the-Loop Email Approval",
    layer: "Cloudflare Email Service + step.waitForEvent()",
    body: "Juryrigg sends an approval email containing the root-cause summary, proposed diff, and a signed, single-use approve/reject link while IncidentWorkflow pauses at step.waitForEvent('human-approval') for up to 24 hours at zero idle Worker CPU.",
  },
  {
    step: "07",
    title: "Isolated Patching, PR Creation & Teardown",
    layer: "Shallow Artifacts Fork + isomorphic-git",
    body: "Only after explicit confirmation on the approval page does Juryrigg create a shallow ephemeral Artifacts fork, mint one short-lived write token (0.2 ops), apply the diff in-Worker via isomorphic-git on a juryrigg/fix-* branch, push to GitHub, open or comment on the PR, and delete the ephemeral fork in finally.",
  },
] as const;

const ENV_VARS = [
  {
    name: "CLOUDFLARE_ACCOUNT_ID",
    location: "packages/infra/.env",
    required: "Deploy",
    purpose:
      "Target Cloudflare account ID where Alchemy provisions Workers, D1, KV, Workflows, Artifacts, and Email.",
  },
  {
    name: "CLOUDFLARE_API_TOKEN",
    location: "packages/infra/.env",
    required: "Deploy",
    purpose:
      "Cloudflare API token with permissions to manage Workers, D1, KV, Workflows, Artifacts, and DNS/routes.",
  },
  {
    name: "ALCHEMY_PASSWORD",
    location: "packages/infra/.env",
    required: "Deploy",
    purpose: "Encryption passphrase for Alchemy state secrets.",
  },
  {
    name: "GITHUB_TOKEN",
    location: "apps/server/.env",
    required: "Recommended",
    purpose:
      "GitHub PAT used to search/list your repositories in Projects, import private repos into Artifacts, read CI logs, push fix branches, and open PRs.",
  },
  {
    name: "GITHUB_WEBHOOK_SECRET",
    location: "apps/server/.env",
    required: "Recommended",
    purpose: "Shared HMAC-SHA256 secret verifying X-Hub-Signature-256 on POST /webhooks/github.",
  },
  {
    name: "BETTER_AUTH_SECRET",
    location: "apps/server/.env",
    required: "Required",
    purpose: "32+ character random signing secret for Better Auth sessions.",
  },
  {
    name: "CORS_ORIGIN / BETTER_AUTH_URL",
    location: "apps/server/.env",
    required: "Required",
    purpose: "Public origin of your deployed web Worker (e.g. https://juryrigg.yourdomain.com).",
  },
  {
    name: "APPROVAL_TOKEN_SECRET",
    location: "apps/server/.env",
    required: "Required (prod)",
    purpose: "HMAC secret signing single-use email approval links.",
  },
  {
    name: "APPROVAL_FROM_EMAIL / APPROVAL_TO_EMAIL",
    location: "apps/server/.env",
    required: "Required (prod)",
    purpose:
      "Verified Cloudflare Email sender and operator destination address for approval emails.",
  },
  {
    name: "CF_LOGPUSH_SECRET",
    location: "apps/server/.env",
    required: "Optional",
    purpose: "Shared secret header for authenticating Cloudflare Logpush webhook deliveries.",
  },
] as const;

const CLONE_INSTALL_CODE = `git clone https://github.com/AbdelilahOu/Juryrigg.git
cd Juryrigg
bun install`;

const SERVER_ENV_CODE = `# apps/server/.env
NODE_ENV=production
BETTER_AUTH_SECRET=replace-with-32-plus-char-random-secret
BETTER_AUTH_URL=https://juryrigg.yourdomain.com
CORS_ORIGIN=https://juryrigg.yourdomain.com

# GitHub Personal Access Token (fetches your repos, reads CI logs, opens fix PRs)
GITHUB_TOKEN=github_pat_your_token_here
GITHUB_WEBHOOK_SECRET=replace-with-webhook-hmac-secret

# Optional Cloudflare Logpush authentication secret
CF_LOGPUSH_SECRET=replace-with-logpush-secret

# Human-in-the-loop approval email signing & addresses
APPROVAL_TOKEN_SECRET=replace-with-approval-hmac-secret
APPROVAL_FROM_EMAIL=alerts@yourdomain.com
APPROVAL_TO_EMAIL=you@yourdomain.com`;

const INFRA_ENV_CODE = `# packages/infra/.env
ALCHEMY_PASSWORD=replace-with-strong-state-passphrase
CLOUDFLARE_ACCOUNT_ID=your-cloudflare-account-id
CLOUDFLARE_API_TOKEN=your-cloudflare-api-token`;

const ALCHEMY_CUSTOMIZE_CODE = `// packages/infra/alchemy.run.ts
export const email = Cloudflare.Email.SendEmail("EMAIL", {
  destinationAddress: "you@yourdomain.com",
  allowedSenderAddresses: ["alerts@yourdomain.com"],
});

export const artifacts = Cloudflare.Artifacts.Namespace("repos", {
  namespace: "juryrigg-repos",
});

// Inside Alchemy.Stack(...)
const webWorker = yield* Cloudflare.Website.Vite("web", {
  rootDir: "../../apps/web",
  domain: "juryrigg.yourdomain.com",
  // ...
});`;

const DEPLOY_COMMANDS_CODE = `# 1. Generate typed env modules from .env.schema files
bun run env:generate

# 2. Deploy D1, KV, Workflows, Artifacts, Email, server Worker, and web Worker
bun run --cwd packages/infra deploy -- --stage prod --yes --no-input

# Or run everything locally (web :3001, server :3000)
bun run dev`;

export function DocsPage(): JSX.Element {
  return (
    <main class="bg-[#09090b] text-[#f4f4f5]">
      {/* Docs Hero Banner */}
      <section class="border-b border-[#27272a] bg-[#0c0c0f]">
        <div class="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-14">
          <p class="text-[11px] uppercase tracking-[0.1em] text-[#71717a]">
            JURYRIGG // DOCUMENTATION &amp; SELF-HOSTING
          </p>
          <div class="mt-3 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div class="max-w-3xl space-y-3">
              <h1 class="text-3xl font-bold tracking-tight text-[#fafafa] sm:text-4xl">
                How Juryrigg works &amp; how to self-host it
              </h1>
              <p class="text-sm leading-relaxed text-[#a1a1aa]">
                Everything you need to understand Juryrigg&apos;s Cloudflare edge pipeline and
                deploy your own instance with a{" "}
                <strong class="text-zinc-100">Cloudflare account</strong> and a{" "}
                <strong class="text-zinc-100">GitHub token</strong>.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2.5">
              <Button href="#self-hosting" variant="primary" size="sm">
                Jump to Self-Hosting ↓
              </Button>
              <Button href="/dashboard/services" variant="secondary" size="sm">
                Open Projects
              </Button>
            </div>
          </div>

          {/* Mobile TOC pills */}
          <nav
            aria-label="Documentation sections"
            class="mt-6 flex flex-wrap gap-1.5 border-t border-[#27272a] pt-4 lg:hidden"
          >
            <For each={TOC_ITEMS}>
              {(item) => (
                <a
                  href={`#${item.id}`}
                  class="rounded-none border border-[#27272a] bg-[#111113] px-2.5 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-500 hover:text-zinc-50"
                >
                  <span class="mr-1.5 text-zinc-500">{item.tag}</span>
                  {item.label}
                </a>
              )}
            </For>
          </nav>
        </div>
      </section>

      {/* Main Content + Sticky Sidebar */}
      <div class="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12">
        {/* Sticky Desktop Sidebar */}
        <aside class="hidden lg:col-span-3 lg:block">
          <div class="sticky top-20 space-y-6">
            <nav aria-label="On this page" class="space-y-1">
              <p class="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
                ON THIS PAGE
              </p>
              <For each={TOC_ITEMS}>
                {(item) => (
                  <a
                    href={`#${item.id}`}
                    class="flex items-center gap-2.5 border-l-2 border-[#27272a] py-1.5 pl-3 text-xs text-zinc-400 transition-colors hover:border-zinc-100 hover:text-zinc-50"
                  >
                    <span class="text-[10px] text-zinc-600">{item.tag}</span>
                    <span>{item.label}</span>
                  </a>
                )}
              </For>
            </nav>

            <div class="space-y-2.5 border border-[#27272a] bg-[#111113] p-4 text-xs">
              <p class="text-[10px] font-semibold uppercase tracking-[0.08em] text-emerald-400">
                PREREQUISITES
              </p>
              <ul class="space-y-1.5 text-[11px] text-zinc-400">
                <li>• Cloudflare account (Workers, D1, KV, Workflows, Artifacts, AI, Email)</li>
                <li>• GitHub Personal Access Token (GITHUB_TOKEN)</li>
                <li>• Bun runtime &amp; custom domain</li>
              </ul>
            </div>
          </div>
        </aside>

        {/* Docs Article */}
        <article class="space-y-16 lg:col-span-9">
          {/* 01 Overview */}
          <section id="overview" class="scroll-mt-20 space-y-5">
            <div class="space-y-1.5 border-b border-[#27272a] pb-3">
              <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">01 // OVERVIEW</p>
              <h2 class="text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl">
                What Juryrigg does
              </h2>
            </div>

            <p class="text-xs leading-relaxed text-[#a1a1aa] sm:text-sm">
              Juryrigg is an autonomous, human-in-the-loop observability and auto-fix agent written
              in TypeScript on the Cloudflare developer platform. Instead of paging you with a raw
              stack trace or blindly pushing unreviewed AI commits, Juryrigg ingests failing GitHub
              CI checks and Cloudflare Workers runtime exceptions, inspects the exact source files
              via Cloudflare Artifacts, validates a unified diff in memory, and sends you an
              approval email before opening a pull request.
            </p>

            <div class="grid gap-3 sm:grid-cols-3">
              <div class="border border-[#27272a] bg-[#111113] p-4">
                <p class="text-[10px] font-bold uppercase tracking-[0.08em] text-zinc-400">
                  TWO WORKERS
                </p>
                <p class="mt-1.5 text-xs leading-relaxed text-zinc-300">
                  <code class="text-zinc-100">apps/web</code> (Solid 2 SSR) proxies API and webhook
                  traffic to private <code class="text-zinc-100">apps/server</code> (Hono/oRPC) over
                  a Service Binding.
                </p>
              </div>
              <div class="border border-[#27272a] bg-[#111113] p-4">
                <p class="text-[10px] font-bold uppercase tracking-[0.08em] text-zinc-400">
                  ZERO CONTAINERS
                </p>
                <p class="mt-1.5 text-xs leading-relaxed text-zinc-300">
                  File reads use Artifacts APIs and patch commits run in-Worker via{" "}
                  <code class="text-zinc-100">isomorphic-git</code>—no VM fleet or external runner
                  needed.
                </p>
              </div>
              <div class="border border-[#27272a] bg-[#111113] p-4">
                <p class="text-[10px] font-bold uppercase tracking-[0.08em] text-zinc-400">
                  EXPLICIT SIGN-OFF
                </p>
                <p class="mt-1.5 text-xs leading-relaxed text-zinc-300">
                  Workflows pause at <code class="text-zinc-100">step.waitForEvent()</code> until
                  you click approve. Juryrigg never pushes to{" "}
                  <code class="text-zinc-100">main</code>.
                </p>
              </div>
            </div>
          </section>

          {/* 02 How It Works */}
          <section id="how-it-works" class="scroll-mt-20 space-y-6">
            <div class="space-y-1.5 border-b border-[#27272a] pb-3">
              <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
                02 // HOW IT WORKS
              </p>
              <h2 class="text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl">
                Seven-stage edge pipeline from error to PR
              </h2>
            </div>

            <ApprovalSequenceSvg />

            <ol class="space-y-3">
              <For each={PIPELINE_STEPS}>
                {(item) => (
                  <li class="border border-[#27272a] bg-[#111113] p-4 sm:p-5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex items-center gap-2.5">
                        <span class="border border-[#27272a] bg-[#09090b] px-2 py-0.5 text-[11px] font-bold text-zinc-300">
                          {item.step}
                        </span>
                        <h3 class="text-sm font-bold text-[#fafafa]">{item.title}</h3>
                      </div>
                      <span class="text-[10px] uppercase tracking-[0.06em] text-zinc-500">
                        {item.layer}
                      </span>
                    </div>
                    <p class="mt-2.5 text-xs leading-relaxed text-[#a1a1aa]">{item.body}</p>
                  </li>
                )}
              </For>
            </ol>
          </section>

          {/* 03 Safety & Quotas */}
          <section id="safety-quotas" class="scroll-mt-20 space-y-5">
            <div class="space-y-1.5 border-b border-[#27272a] pb-3">
              <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
                03 // SAFETY &amp; QUOTAS
              </p>
              <h2 class="text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl">
                Guardrails &amp; Artifacts free-tier discipline
              </h2>
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <div class="space-y-2 border border-[#27272a] bg-[#111113] p-5">
                <h3 class="text-xs font-bold uppercase tracking-[0.08em] text-zinc-100">
                  Security Invariants
                </h3>
                <ul class="space-y-2 text-xs leading-relaxed text-[#a1a1aa]">
                  <li>
                    <span class="text-emerald-400">✓</span>{" "}
                    <strong class="text-zinc-200">Private server Worker:</strong>{" "}
                    <code>apps/server</code> sets <code>workersDev: false</code> and has no public
                    route—all traffic enters through <code>apps/web</code> via the <code>API</code>{" "}
                    Service Binding.
                  </li>
                  <li>
                    <span class="text-emerald-400">✓</span>{" "}
                    <strong class="text-zinc-200">Zero autonomous merges:</strong> Protected branch
                    guards reject <code>main</code>/<code>master</code> head branches before any
                    GitHub API request is made.
                  </li>
                  <li>
                    <span class="text-emerald-400">✓</span>{" "}
                    <strong class="text-zinc-200">No secret leakage:</strong> Structured{" "}
                    <code>evlog</code> logging automatically redacts tokens, cookies, HMAC headers,
                    and approval URLs.
                  </li>
                </ul>
              </div>

              <div class="space-y-2 border border-[#27272a] bg-[#111113] p-5">
                <h3 class="text-xs font-bold uppercase tracking-[0.08em] text-zinc-100">
                  Cloudflare Artifacts Quota Strategy
                </h3>
                <ul class="space-y-2 text-xs leading-relaxed text-[#a1a1aa]">
                  <li>
                    <span class="text-emerald-400">✓</span>{" "}
                    <strong class="text-zinc-200">0.01 ops reads:</strong> Diagnosis reads targeted
                    files with <code>repo.readFile()</code> instead of cloning up front (100 reads =
                    1 weighted op).
                  </li>
                  <li>
                    <span class="text-emerald-400">✓</span>{" "}
                    <strong class="text-zinc-200">Post-approval shallow forks:</strong> Forks use{" "}
                    <code>depth: 1</code> and mint a single short-lived write token (0.2 ops) only
                    after human approval.
                  </li>
                  <li>
                    <span class="text-emerald-400">✓</span>{" "}
                    <strong class="text-zinc-200">Immediate teardown:</strong> Ephemeral Artifacts
                    repos are deleted in <code>finally</code> (including error paths) to stay well
                    under the 100 MB free-tier cap.
                  </li>
                </ul>
              </div>
            </div>
          </section>

          {/* 04 Self-Hosting Guide */}
          <section id="self-hosting" class="scroll-mt-20 space-y-6">
            <div class="space-y-1.5 border-b border-[#27272a] pb-3">
              <p class="text-[11px] uppercase tracking-[0.08em] text-emerald-400">
                04 // SELF-HOSTING GUIDE
              </p>
              <h2 class="text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl">
                Self-host Juryrigg on your Cloudflare account
              </h2>
            </div>

            <SelfHostingTopologySvg />

            {/* Prerequisites callout */}
            <div class="space-y-4 border border-[#27272a] bg-[#111113] p-5">
              <h3 class="text-xs font-bold uppercase tracking-[0.08em] text-zinc-100">
                What you need before starting
              </h3>
              <div class="grid gap-4 sm:grid-cols-2">
                <div class="space-y-2 border border-[#27272a] bg-[#09090b] p-4">
                  <p class="text-xs font-bold text-zinc-100">1. Cloudflare Account</p>
                  <p class="text-xs leading-relaxed text-[#a1a1aa]">
                    Your Cloudflare account hosts the entire stack: Workers, D1, KV, Workflows,
                    Cloudflare Artifacts, Workers AI, and Cloudflare Email Service (with a verified
                    sender domain and destination address). You&apos;ll need your{" "}
                    <code class="text-zinc-200">CLOUDFLARE_ACCOUNT_ID</code> and a{" "}
                    <code class="text-zinc-200">CLOUDFLARE_API_TOKEN</code> for Alchemy 2
                    deployment.
                  </p>
                </div>

                <div class="space-y-2 border border-[#27272a] bg-[#09090b] p-4">
                  <p class="text-xs font-bold text-zinc-100">2. GitHub Token (GITHUB_TOKEN)</p>
                  <p class="text-xs leading-relaxed text-[#a1a1aa]">
                    Create a GitHub Personal Access Token (fine-grained or classic) so Juryrigg can
                    fetch your accessible GitHub repositories for the one-click project picker,
                    import private repos into Artifacts, read failed GitHub Actions logs, push{" "}
                    <code class="text-zinc-200">juryrigg/fix-*</code> branches, and open PRs.
                  </p>
                  <div class="flex flex-wrap gap-1.5 pt-1 text-[10px]">
                    <span class="border border-[#27272a] bg-[#111113] px-2 py-0.5 text-zinc-300">
                      Contents: Read &amp; Write
                    </span>
                    <span class="border border-[#27272a] bg-[#111113] px-2 py-0.5 text-zinc-300">
                      Pull requests: Read &amp; Write
                    </span>
                    <span class="border border-[#27272a] bg-[#111113] px-2 py-0.5 text-zinc-300">
                      Actions &amp; Checks: Read
                    </span>
                    <span class="border border-[#27272a] bg-[#111113] px-2 py-0.5 text-zinc-300">
                      Metadata: Read
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Step 1 */}
            <div class="space-y-3">
              <h3 class="text-sm font-bold text-[#fafafa]">Step 1 — Clone and install</h3>
              <p class="text-xs leading-relaxed text-[#a1a1aa]">
                Juryrigg uses Bun and Vite+ across the monorepo. Clone the repository and install
                workspace dependencies:
              </p>
              <CodeBlock title="Terminal" language="bash" code={CLONE_INSTALL_CODE} />
            </div>

            {/* Step 2 */}
            <div class="space-y-3">
              <h3 class="text-sm font-bold text-[#fafafa]">
                Step 2 — Configure server and infrastructure environment files
              </h3>
              <p class="text-xs leading-relaxed text-[#a1a1aa]">
                Environment variables are validated with Varlock schemas in{" "}
                <code class="text-zinc-200">apps/server/.env.schema</code> and{" "}
                <code class="text-zinc-200">packages/infra/.env.schema</code>. Create your local{" "}
                <code class="text-zinc-200">.env</code> files (never commit secrets):
              </p>
              <div class="space-y-3">
                <CodeBlock title="apps/server/.env" language="dotenv" code={SERVER_ENV_CODE} />
                <CodeBlock title="packages/infra/.env" language="dotenv" code={INFRA_ENV_CODE} />
              </div>
            </div>

            {/* Step 3 */}
            <div class="space-y-3">
              <h3 class="text-sm font-bold text-[#fafafa]">
                Step 3 — Update your domain &amp; email addresses in Alchemy
              </h3>
              <p class="text-xs leading-relaxed text-[#a1a1aa]">
                Open <code class="text-zinc-200">packages/infra/alchemy.run.ts</code> and replace
                the custom domain, Cloudflare Email sender/destination addresses, and Artifacts
                namespace with your own values:
              </p>
              <CodeBlock
                title="packages/infra/alchemy.run.ts"
                language="ts"
                code={ALCHEMY_CUSTOMIZE_CODE}
              />
            </div>

            {/* Step 4 */}
            <div class="space-y-3">
              <h3 class="text-sm font-bold text-[#fafafa]">Step 4 — Deploy to Cloudflare</h3>
              <p class="text-xs leading-relaxed text-[#a1a1aa]">
                Regenerate typed env bindings and let Alchemy 2 provision D1 (with Drizzle
                migrations), KV, Workflows, Artifacts, Email, and both Workers:
              </p>
              <CodeBlock
                title="Deploy with Alchemy 2"
                language="bash"
                code={DEPLOY_COMMANDS_CODE}
              />
            </div>

            {/* Step 5 */}
            <div class="space-y-3">
              <h3 class="text-sm font-bold text-[#fafafa]">
                Step 5 — Select your GitHub repositories &amp; add webhooks
              </h3>
              <ol class="space-y-2.5 border border-[#27272a] bg-[#111113] p-5 text-xs leading-relaxed text-[#a1a1aa]">
                <li>
                  <strong class="text-zinc-100">1. Sign in to your console:</strong> Open your
                  deployed domain, create your operator account at{" "}
                  <code class="text-zinc-200">/login</code>, and navigate to{" "}
                  <code class="text-zinc-200">/dashboard/services</code>.
                </li>
                <li>
                  <strong class="text-zinc-100">2. Search &amp; click your repo:</strong> Because{" "}
                  <code class="text-zinc-200">GITHUB_TOKEN</code> is configured on the server, your
                  accessible GitHub repositories appear automatically in the{" "}
                  <strong class="text-zinc-200">GitHub Repositories</strong> tab—search and click{" "}
                  <strong class="text-zinc-200">Connect</strong> (or use{" "}
                  <strong class="text-zinc-200">Manual / Worker</strong> for custom Cloudflare
                  Worker script names).
                </li>
                <li>
                  <strong class="text-zinc-100">3. Register the GitHub webhook:</strong> Copy the{" "}
                  <code class="text-zinc-200">/webhooks/github</code> URL from the Projects page,
                  add it in your GitHub repo under{" "}
                  <span class="text-zinc-200">Settings → Webhooks</span> with content type{" "}
                  <code class="text-zinc-200">application/json</code>, your{" "}
                  <code class="text-zinc-200">GITHUB_WEBHOOK_SECRET</code>, and subscribe to{" "}
                  <code class="text-zinc-200">Check runs</code>,{" "}
                  <code class="text-zinc-200">Workflow runs</code>, and{" "}
                  <code class="text-zinc-200">Pull requests</code>.
                </li>
                <li>
                  <strong class="text-zinc-100">4. Optional Cloudflare Logpush:</strong> Point your
                  Workers runtime exception Logpush job to{" "}
                  <code class="text-zinc-200">/webhooks/cloudflare</code> with your{" "}
                  <code class="text-zinc-200">CF_LOGPUSH_SECRET</code>.
                </li>
              </ol>
            </div>
          </section>

          {/* 05 Env Reference */}
          <section id="env-reference" class="scroll-mt-20 space-y-5">
            <div class="space-y-1.5 border-b border-[#27272a] pb-3">
              <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
                05 // ENVIRONMENT REFERENCE
              </p>
              <h2 class="text-xl font-bold tracking-tight text-[#fafafa] sm:text-2xl">
                Configuration variables
              </h2>
            </div>

            <div class="overflow-x-auto border border-[#27272a] bg-[#0c0c0f]">
              <table class="w-full table-fixed border-collapse text-left text-xs">
                <thead>
                  <tr class="border-b border-[#27272a] bg-[#111113] text-[10px] uppercase tracking-[0.08em] text-zinc-400">
                    <th class="w-[34%] px-3.5 py-3 font-semibold">Variable &amp; File</th>
                    <th class="w-[16%] px-3.5 py-3 font-semibold">Requirement</th>
                    <th class="w-[50%] px-3.5 py-3 font-semibold">Purpose</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[#27272a]">
                  <For each={ENV_VARS}>
                    {(envVar) => (
                      <tr class="align-top hover:bg-[#111113]">
                        <td class="break-words px-3.5 py-3">
                          <code class="block font-semibold text-zinc-100">{envVar.name}</code>
                          <code class="mt-0.5 block text-[11px] text-zinc-500">
                            {envVar.location}
                          </code>
                        </td>
                        <td class="px-3.5 py-3">
                          <span class="inline-block rounded-none border border-[#27272a] bg-[#111113] px-2 py-0.5 text-[10px] uppercase tracking-[0.06em] text-zinc-300">
                            {envVar.required}
                          </span>
                        </td>
                        <td class="px-3.5 py-3 leading-relaxed text-[#a1a1aa]">{envVar.purpose}</td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-4 border border-[#27272a] bg-[#111113] p-5">
              <div class="space-y-1">
                <p class="text-xs font-bold text-zinc-100">Ready to connect your first repo?</p>
                <p class="text-xs text-[#a1a1aa]">
                  Open the console to search your GitHub repositories and monitor incoming
                  incidents.
                </p>
              </div>
              <div class="flex items-center gap-2.5">
                <Button href="/dashboard/services" variant="primary" size="sm">
                  Go to Projects
                </Button>
                <Button href="/" variant="secondary" size="sm">
                  Back to Overview
                </Button>
              </div>
            </div>
          </section>
        </article>
      </div>
    </main>
  );
}
