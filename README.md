# Juryrigg

A side project built to experiment with Cloudflare's newer developer platform features in a real end-to-end app — specifically **Cloudflare Artifacts** (Git-compatible versioned storage), **Cloudflare Workflows**, the **Clef 2** decision model (`@cf/cloudflare/clef-2`), **Workers AI**, **Cloudflare Email Service**, **D1/KV**, and private **Service Bindings**.

Juryrigg watches connected repositories and services via GitHub webhooks and Cloudflare Logpush, triages incoming failures with Clef 2, inspects source files via Cloudflare Artifacts, drafts a fix with Workers AI, emails you a signed approval link, and only pushes a patch branch / opens a PR after you explicitly approve it.

## How the pipeline works

1. **Webhook ingestion & dedup:** GitHub (`check_run`, `workflow_run`, `pull_request`) and Cloudflare Logpush alerts hit `apps/web`, which proxies them to the private `apps/server` Worker over a Cloudflare Service Binding (`API`). Payloads are HMAC-verified, fingerprinted, deduplicated in KV/D1, and matched to a connected project.
2. **Durable orchestration (Cloudflare Workflows):** Each new incident starts an `IncidentWorkflow` instance. For GitHub Actions failures, it fetches the failed job logs so downstream steps see the actual compiler/runtime error.
3. **Pass 0 triage (Clef 2 decision model):** `@cf/cloudflare/clef-2` classifies the incident (`code_bug`, `setup_or_config`, `transient_external`, or `not_actionable`) and scores `is_patchable_in_code` and severity. Setup/config issues or transient failures are dismissed early without touching Artifacts or generative models.
4. **Read-only code inspection (Cloudflare Artifacts):** If Clef 2 marks the failure patchable, Juryrigg auto-imports the repo into Cloudflare Artifacts on demand, resolves monorepo package-relative paths, and reads only the relevant source files via `repo.readFile()`.
5. **Two-pass diagnosis & dry-run validation (Workers AI):** `@cf/qwen/qwen2.5-coder-32b-instruct` verifies the bug against the real source files (Pass 1) and generates a unified diff (Pass 2). Every diff is dry-run validated in memory before an email is ever sent (with one automatic retry on mismatch).
6. **Human-in-the-loop approval (Email + `step.waitForEvent`):** Cloudflare Email Service sends a signed, single-use approve/reject email while the Workflow pauses at `step.waitForEvent("human-approval")`. Nothing is pushed until you explicitly confirm on the approval page.
7. **Isolated patching & PR creation:** On approval, Juryrigg creates a shallow ephemeral fork in Cloudflare Artifacts, mints a short-lived write token, applies the diff in-Worker with `isomorphic-git` on a `juryrigg/fix-*` branch (never pushing to `main`), pushes to GitHub, opens a PR or comments on the failing PR, and deletes the ephemeral Artifacts fork in `finally`.

## Stack

- **Web (`apps/web`):** Solid 2 SSR, `@solidjs/router`, `@tanstack/solid-query`, Tailwind CSS 4, `@ui-sdk/solid` + `@ui-sdk/core`
- **API (`apps/server`, `packages/api`):** Private Cloudflare Worker (no public domain / `workers.dev`), Hono, oRPC, Better Auth, `evlog`
- **Data & Infra (`packages/db`, `packages/infra`):** Drizzle ORM on Cloudflare D1, KV, Workflows, Artifacts, Workers AI, Email Service, provisioned with Alchemy 2
- **Tooling:** Bun, Vite+ (`vp`), Varlock

## Project structure

```text
Juryrigg/
├── apps/
│   ├── web/        # Solid 2 SSR frontend + Service Binding proxy
│   └── server/     # Private Hono/oRPC Worker, webhooks, IncidentWorkflow, adapters
├── packages/
│   ├── api/        # Domain services, oRPC routers, diff applier, diagnosis & triage logic
│   ├── auth/       # Better Auth config
│   ├── db/         # Drizzle D1 schema & migrations
│   └── infra/      # Alchemy 2 Cloudflare stack
└── docs/project/   # Architecture, ADRs, roadmap
```

## Local development

```bash
bun install
bun run env:generate
bun run dev
```

Useful scripts:

- `bun run check` — formatting, linting, and type-checking across the workspace
- `bun run test` — run unit and integration tests (`packages/api`, `apps/server`, `apps/web`)
- `bun run build` — build all apps and packages
- `bun run db:generate` — generate Drizzle migrations for D1
- `bun run --cwd packages/infra deploy -- --stage prod --yes --no-input` — deploy to Cloudflare
