# Decisions

Short records. Newest last. Format: context → decision → consequence.

## ADR-001 — Keep the Better-T-Stack layout as a modular monolith (Phase 0)

- **Context:** The scaffold provides `apps/web`, `apps/server`, and
  `packages/{api,auth,db,infra,config}`.
- **Decision:** Extend the existing layout. Domain modules live as oRPC routers/services under
  `packages/api/src/modules/<module>/`, or a new `packages/*` when shared outside the API. Never
  put domain logic in Hono route handlers or UI components.
- **Consequence:** No unnecessary restructuring; [ARCHITECTURE](ARCHITECTURE.md) is the source
  of truth.

## ADR-002 — Infrastructure is defined with Alchemy, not wrangler (Phase 0)

- **Context:** The scaffold provisions D1 and both Workers in `packages/infra/alchemy.run.ts`.
- **Decision:** All Cloudflare resources (D1, KV, Workers, Workflows, Artifacts, Workers AI,
  crons) are declared in `packages/infra/alchemy.run.ts`.
- **Consequence:** No `wrangler.toml` / `wrangler.jsonc`. Alchemy is beta; pin its version.
  Verify binding support for Workflows and Artifacts in a Phase 1 spike.

## ADR-003 — Pin pre-release dependencies (Phase 0)

- **Context:** Drizzle 1.0 rc, Solid Query rc, and Alchemy beta are pre-release dependencies.
- **Decision:** Pin exact versions for pre-release packages; upgrades go through their own issue.
- **Consequence:** Upgrades are deliberate and reviewed.

## ADR-004 — Cloudflare Workflows for durable human-in-the-loop orchestration (Phase 0)

- **Context:** AI diagnosis can take multiple inference calls, and waiting for human approval
  on Discord/Slack/Telegram can take minutes or hours. Standard Workers cannot stay alive across
  indefinite waits without burning CPU or timing out.
- **Decision:** Run each unique incident as a Cloudflare Workflow instance and pause before any
  repository mutation using `step.waitForEvent()`.
- **Consequence:** Zero idle Worker CPU during approval waits, durable retries across steps, and
  clean separation between fast `200 OK` webhook ingestion and long-running remediation.

## ADR-005 — Artifacts free-tier quota discipline (Phase 0)

- **Context:** Cloudflare Artifacts' free tier caps storage at 100 MB account-wide, 32 MB per
  repo, and 1,000 weighted ops/day (`repo.readFile()` = 0.01 ops, write token = 0.2 ops,
  clone/fetch = 1.0 op).
- **Decision:**
  - Read source files during diagnosis via the Artifacts binding (`repo.readFile()`), never by
    cloning upfront.
  - Only create a zero-history shallow fork and mint a single short-lived write token after
    explicit human approval.
  - Delete the ephemeral Artifacts repo immediately after pushing (and in failure cleanup).
- **Consequence:** Keeps daily operations and peak storage comfortably inside free-tier limits.

## ADR-006 — Two-pass Workers AI diagnosis and zero autonomous merges (Phase 0)

- **Context:** Production logs include transient network blips and third-party outages; pushing
  unverified patches or merging automatically risks breaking production.
- **Decision:** Run Workers AI in two passes — Pass 1 verifies the failure is a real code bug,
  Pass 2 produces a minimal unified diff and explanation — and always require explicit human
  approval before pushing a single squashed commit to a non-default branch/PR.
- **Consequence:** Higher signal-to-noise ratio in alerts, zero autonomous pushes to `main`,
  and every code change remains human-reviewed and reversible.

## ADR-007 — Alchemy 2 Cloudflare binding support and local simulation strategy (Phase 1)

- **Context:** Phase 2–5 features depend on Cloudflare KV, Workflows, Workers AI, and
  Artifacts. We inspected `@alchemy.run/cloudflare@2.0.0-beta.88` and
  `@alchemy.run/cloudflare-runtime@2.0.0-beta.88` and type-checked `Cloudflare.InferEnv`
  against `@cloudflare/workers-types@5.20261217.1` to confirm binding support and `alchemy dev`
  simulation behavior before writing feature code.
- **Decision:** Keep all Cloudflare resources in `packages/infra/alchemy.run.ts` (no
  `wrangler.*`) and roll out bindings according to their verified local-dev behavior:
  - **KV (`Cloudflare.KV.Namespace("dedup")` → `ServerEnv["DEDUP_KV"]: KVNamespace`):**
    Fully simulated locally via `KvNamespace.local` (disk-backed DO/SQLite). Wired into
    `packages/infra/alchemy.run.ts` immediately.
  - **Workflows (`Cloudflare.Workflow<Params>("IncidentWorkflow", { className: "IncidentWorkflow" })` → `Workflow<Params>`):**
    Fully simulated locally via `Workflows.local` (disk-backed `workflows/` storage,
    supporting `create`, `get`, `status`, `sendEvent`, `pause`/`resume`/`terminate`, and
    `step.waitForEvent()`). Defer wiring into `server.env` until Phase 3 exports the
    `WorkflowEntrypoint` subclass from `apps/server/src/index.ts`, since `workerd` and deploy
    validate that `className` is exported.
  - **Workers AI (`Cloudflare.Workers.AI()` → `Ai`; optional `Cloudflare.AI.Gateway`):**
    **Remote-proxy only** in `alchemy dev` (`Ai.remote()` via Cloudflare preview session; no
    offline simulator). Defer wiring into `server.env` until Phase 3/4 and wrap behind an
    injectable service interface with an in-memory fake for tests and offline local dev.
  - **Artifacts (`Cloudflare.Artifacts.Namespace("repos", { namespace: "juryrigg-repos" })` → `Artifacts`):**
    Implicit binding marker (no deploy-time provisioning). **Remote-proxy only** in Alchemy
    `2.0.0-beta.88` (`Artifacts.remote()`; unlike Wrangler/Miniflare, `@alchemy.run/cloudflare-runtime`
    has no `Artifacts.local()` yet). Defer wiring into `server.env` until Phase 3/4 and wrap
    behind an injectable `ArtifactsClient` port with an in-memory fake so tests and offline dev
    never require Cloudflare auth or consume the 100 MB / 1,000 weighted ops/day free-tier
    quota.
- **Consequence:** All four bindings have verified `Cloudflare.InferEnv` types without
  breaking offline `alchemy dev` or introducing `wrangler.*` config. Revisit
  `Artifacts.local()` if a future Alchemy upgrade adds local simulation.

## ADR-008 — `isomorphic-git` in-Worker as default Git runtime; defer Sandbox SDK (Phase 1)

- **Context:** After explicit human approval, Juryrigg must shallow-fork or fetch the target
  branch from Cloudflare Artifacts, apply an AI-generated unified diff, create a single
  squashed commit, and push over Git Smart HTTP — while staying within Workers isolate limits
  (128 MB RAM; 30s default Workflow step CPU, configurable up to 5 min on Paid) and Artifacts
  free-tier caps (100 MB account-wide, 32 MB/repo, 1,000 weighted ops/day).
- **Decision:** Use **`isomorphic-git` in-Worker** (paired with a minimal in-memory `fs`
  adapter, Web `fetch` HTTP client, and a pure-TS unified diff applier) behind a
  `GitPatchRuntime` interface for Phases 4–5. Defer **Cloudflare Sandbox SDK**
  (`@cloudflare/sandbox` on Cloudflare Containers) as an optional future `GitPatchRuntime`
  implementation when pre-push test/build execution (`bun test`, `tsc`, etc.) or > 32 MB
  repositories are required.
- **Tradeoffs & limit analysis:**
  - **`isomorphic-git` (chosen default):** Works on Workers Free and Paid; zero container cold
    start, zero Docker/Dockerfile build pipeline, zero Container/DO billing; aligns with
    Cloudflare's official Artifacts Worker pattern. Naturally bounded by Artifacts' 32 MB/repo
    free-tier ceiling: enforcing `shallow: true, depth: 1, singleBranch: true` and rejecting
    unpacked trees above a 25 MB safety guard keeps memory comfortably under the 128 MB
    isolate limit and packfile CPU well under Workflows' 30s step CPU budget. Limitation:
    cannot run shell commands or target-repo test suites.
  - **Cloudflare Sandbox SDK (deferred):** Provides a real Linux microVM (`lite` 256 MiB RAM /
    2 GB disk and up), native `git` CLI, and arbitrary test execution, and is supported by
    Alchemy 2 (`Cloudflare.Container`). However, it requires the **Workers Paid plan**
    ($5/mo minimum) plus active Container + Durable Object + egress billing, adds container
    cold-start latency, and requires local Docker for dev/builds — unnecessary overhead for
    diff-apply + commit + push.
  - **Implementation guardrails:** Strip the `?expires=<unix>` suffix from Artifacts write
    tokens when authenticating over Git Smart HTTP Basic auth (`https://x:<secret>@...`);
    always delete the ephemeral Artifacts repo in a `finally` block (including on error
    paths).
- **Consequence:** Free-tier-compatible, sub-second, zero-container patching for MVP, with a
  clean interface boundary to add Sandbox SDK verification later without rewriting Workflows.

## ADR-009 — Cloudflare Clef 2 (`@cf/cloudflare/clef-2`) as Pass 0 triage gate in `IncidentWorkflow` (Phase 3)

- **Context:** Incoming runtime errors and CI failures include transient upstream blips,
  non-actionable noise, and setup/configuration issues (missing env vars, invalid secrets,
  broken bindings) in addition to genuine code bugs. Calling Artifacts (`repo.readFile()`)
  and generative Workers AI coding models on every error wastes Artifacts quota, AI neurons,
  and latency, and risks generating bogus diffs for setup/config issues.
- **Decision:** Run **Cloudflare Clef 2 (`@cf/cloudflare/clef-2`)** on Workers AI behind an
  injectable `ClefTriagePort` (with an in-memory fake for offline dev and tests per ADR-007)
  as a fast **Pass 0 triage gate** inside `IncidentWorkflow`, _before_ Artifacts file reads
  and generative Pass 1/Pass 2 diagnosis.
  - Typed questions schema (`env.AI.run("@cf/cloudflare/clef-2", { model: "clef-2", state, questions })`):
    - `error_category` (`choice`): `code_bug` | `setup_or_config` | `transient_external` | `not_actionable`
    - `is_patchable_in_code` (`noul`): calibrated probability `[0, 1]` that a minimal source-code patch can safely fix the issue
    - `severity` (`score`): ordered rubric `["Low", "Medium", "High", "Critical"]`
  - Deterministic routing:
    - `transient_external` or `not_actionable` → dismiss immediately (0 Artifacts reads, 0 generative LLM calls).
    - `setup_or_config` → persist triage reasoning and dismiss from code-patching (do not generate a bogus code diff).
    - `code_bug` with `is_patchable_in_code` meeting the configured threshold (default `>= 0.5`) → proceed to Artifacts `repo.readFile()` inspection and generative Pass 1/Pass 2 diagnosis.
- **Consequence:** Zero output-token billing on triage, calibrated probability-driven
  branching without fragile text parsing, fewer wasted Artifacts/AI operations, and clean
  separation between code bugs and setup/configuration issues.

## ADR-010 — Cloudflare Email Service as primary human-in-the-loop approval channel (Phase 4)

- **Context:** Juryrigg needs a reliable, low-setup, zero-external-API-key human-in-the-loop
  approval channel before any code patch is applied or pushed. The account already has
  `ar7al.dev` (`contact@ar7al.dev`) onboarded on Cloudflare Email Service with
  `abdelilah4dev@gmail.com` verified as destination.
- **Decision:** Use **Cloudflare Email Service** (`Cloudflare.Email.SendEmail` in Alchemy 2 →
  `env.EMAIL.send({ from, to, subject, text, html })`) as the primary human-in-the-loop approval
  channel, with Discord/Slack/Telegram deferred as optional future adapters behind the same
  notification port.
  - Approval links carry short-lived, constant-time HMAC-SHA256-signed tokens bound to
    `(incidentId, diagnosisId, workflowInstanceId, action, nonce, exp)` with single-use nonce
    consumption in KV (`DEDUP_KV`).
  - `GET /approvals/:token` renders a safe HTML confirmation page and **never mutates state**
    so email security scanners and link prefetchers cannot auto-approve a fix.
  - `POST /approvals/:token` verifies the token, consumes the single-use nonce, and fires
    `INCIDENT_WORKFLOW.get(workflowInstanceId).sendEvent({ type: "human-approval", ... })`.
- **Consequence:** Zero third-party webhook secrets or chat-bot hosting required to ship MVP
  approvals, native Cloudflare binding with local emulation, and strong protection against
  accidental link-prefetch approvals.

## ADR-011 — Private API Worker via Cloudflare Service Binding (Post-Phase 7)

- **Context:** Exposing `apps/server` on its own public subdomain (`juryrigg-api.ar7al.dev`)
  or `*.workers.dev` increases public attack surface and requires managing separate origins
  and TLS for the API.
- **Decision:** Keep `apps/server` completely private (no custom domain, `workers.dev`
  disabled) and bind it to `apps/web` via a Cloudflare **Service Binding** (`API`) in
  `packages/infra/alchemy.run.ts`. Proxy `/api/auth/*`, `/rpc/*`, `/webhooks/*`, and
  `/approvals/*` through `apps/web` using `env.API.fetch(...)` (with `VITE_SERVER_URL`
  fallback only for local bare dev). Set `BETTER_AUTH_URL` and public approval/webhook URLs
  to `https://juryrigg.ar7al.dev`.
- **Consequence:** Zero direct public exposure of `apps/server`, single first-party origin
  (`https://juryrigg.ar7al.dev`), zero extra DNS/TLS surface, and sub-millisecond Worker-to-
  Worker RPC over Cloudflare's internal network.

## ADR-012 — Vercel UI SDK (`@ui-sdk/solid` + `@ui-sdk/core`) for web UI primitives (Post-Phase 7)

- **Context:** Custom interactive primitives (dialogs, tabs, menus, overlays, focus/keyboard
  management) are error-prone to maintain by hand.
- **Decision:** Standardize on `@ui-sdk/solid` + `@ui-sdk/core` (pinned exact versions, never
  the React adapter) for interactive UI primitives in `apps/web/src/components/ui/` and
  feature screens, excluding `@ui-sdk/core` from Vite `optimizeDeps.exclude`.
- **Consequence:** Accessible, keyboard-safe Solid 2 UI interactions with minimal boilerplate
  and consistent styling via Tailwind 4 wrappers.
