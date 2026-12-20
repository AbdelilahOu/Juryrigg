# Architecture

Modular monolith on Cloudflare Workers, scaffolded with Better-T-Stack. Every piece of the
observability, diagnosis, approval, and patching pipeline runs on Cloudflare's edge. See
[DECISIONS](DECISIONS.md) for why.

## Core architecture & stack

| Layer             | Service / Technology                                 | Role in the system                                                                                                                                                               |
| ----------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ingestion         | Workers Logs / Logpush & GitHub Webhooks             | Captures unhandled exceptions, 5xx spikes, and opened/updated/failing PR & workflow events.                                                                                      |
| Orchestration     | Cloudflare Workflows                                 | Durable, multi-step state machine; pauses via `step.waitForEvent()` while waiting for human approval.                                                                            |
| State & Dedup     | D1 (SQLite) / KV                                     | Tracks active incidents, deduplicates noisy log spikes, maps Worker/Pages services to GitHub repos.                                                                              |
| Code Workspace    | Cloudflare Artifacts                                 | Programmable, ephemeral Git repos for cheap file reads (`repo.readFile()`) and shallow patch forks.                                                                              |
| Intelligence      | Workers AI                                           | Two-pass coding model: verifies real code bugs vs transient blips, then generates unified diffs.                                                                                 |
| Git Runtime       | `isomorphic-git` (in-Worker)                         | Applies AI-generated unified diffs in memory, creates a squashed commit, and pushes over Git Smart HTTP (Sandbox SDK deferred to optional test-verification phase; see ADR-008). |
| Human-in-the-Loop | Discord / Slack / Telegram Webhooks                  | Sends diagnosis + proposed diff with Approve / Reject actions before anything touches GitHub.                                                                                    |
| Dashboard & API   | Solid 2 SSR (`apps/web`) + Hono/oRPC (`apps/server`) | Manages connected repos, service-to-repo mappings, incident history, and approval/policy settings.                                                                               |

## Repository layout

| Path              | Role                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/web`        | Solid 2 SSR app, its own Worker (dev `:3001`). Filesystem routes in `src/routes`, oRPC client in `src/utils/orpc.ts`, auth client in `src/lib/auth-client.ts`.     |
| `apps/server`     | Hono Worker (dev `:3000`). Entry `src/index.ts`, oRPC `/rpc`, OpenAPI `/api-reference`, Better Auth `/api/auth/*`, webhook ingestion, Workflows entrypoint, evlog. |
| `packages/api`    | oRPC routers and `publicProcedure` / `protectedProcedure`. Context = `{ session, db }`. Domain modules go here.                                                    |
| `packages/auth`   | Better Auth configuration (`src/index.ts`, `src/client.ts`) backed by Drizzle ORM.                                                                                 |
| `packages/db`     | Drizzle schema (`src/schema`), relations (`src/relations.ts`), migrations (`src/migrations`), drizzle-kit config.                                                  |
| `packages/infra`  | Alchemy stack (`alchemy.run.ts`): D1 (`DB`), KV (`DEDUP_KV`), both Workers, and (as Phases 3–4 land) Workflows, Artifacts, and Workers AI. No wrangler.            |
| `packages/config` | Shared `tsconfig.base.json`.                                                                                                                                       |

## End-to-end execution flow

```text
Workers Logs / Logpush ─┐
GitHub Webhooks ────────┴─► Ingest Worker (verify signature, normalize, dedup in D1/KV, 200 OK)
                              └─► Cloudflare Workflow (per unique incident)
                                    ├─ 0. Clef 2 triage gate (@cf/cloudflare/clef-2: code_bug vs setup_or_config vs transient_external vs not_actionable)
                                    ├─ 1. Inspect files via Artifacts binding (repo.readFile, 0.01 ops)
                                    ├─ 2. Workers AI Pass 1 (Verify bug) → Pass 2 (Generate unified diff)
                                    ├─ 3. Notify Discord / Slack / Telegram with Approve / Reject
                                    ├─ 4. step.waitForEvent() — paused with zero Worker CPU
                                    └─ 5. On Approve:
                                          ├─ Mint 1 short-lived Artifacts write token (0.2 ops)
                                          ├─ Shallow fork → apply patch (`isomorphic-git` in-Worker)
                                          ├─ Push 1 squashed commit → open/update GitHub PR
                                          └─ Delete ephemeral Artifacts repo immediately
```

Dashboard & management flow:

```text
Browser ──► web Worker (apps/web, dev :3001)
             └─ Solid 2 SSR + Solid Query + oRPC client
                 └─► server Worker (apps/server, dev :3000)
                      ├─ /api/auth/* → Better Auth
                      └─ /rpc/*      → oRPC router → domain service → Drizzle → D1 (`DB`)
```

## Where code goes

Never dump files flat in `src/` — follow these package-specific folder layouts:

- **Server Worker (`apps/server/src/`):**
  - `index.ts`: thin Worker entrypoint (exports HTTP handler + future WorkflowEntrypoint /
    scheduled handlers).
  - `http/app.ts`: Hono app composition (oRPC `/rpc`, OpenAPI `/api-reference`, Better Auth
    `/api/auth/*`, and mounted HTTP routes).
  - `http/middleware/`: Hono middleware (`csrf.ts`, `logging.ts`, auth-identify, etc.).
  - `http/routes/`: non-oRPC HTTP endpoints (e.g. `webhooks/` for Cloudflare & GitHub webhooks,
    future approval callbacks).
  - `jobs/`: Cloudflare Workflows, cron handlers, and queue consumers.
  - `adapters/`: Cloudflare binding & external provider glue (D1/KV/Artifacts/Workers AI/GitHub).
- **Domain logic (`packages/api/src/`):** one folder per module in
  `packages/api/src/modules/<module>/`:
  - `<module>.schemas.ts`: Zod input/output schemas (`.strict()`).
  - `<module>.service.ts`: Drizzle queries and domain rules, scoped to the authenticated user/org.
  - `<module>.router.ts`: thin `publicProcedure` / `protectedProcedure` handlers; mounted in
    `packages/api/src/routers/index.ts`.
  - `<module>.ports.ts` (optional): injectable interfaces for Cloudflare bindings / external APIs.
  - `<module>.test.ts`: oRPC, service, and ownership tests.
    Never put business logic in Hono route handlers or UI components.
- **Database tables:** `packages/db/src/schema/<module>.ts`, exported from `schema/index.ts`;
  relations defined in `packages/db/src/relations.ts`.
- **Cloudflare resources:** D1, KV, Workflows, Artifacts, Workers AI, Sandbox, crons, etc. are
  declared in `packages/infra/alchemy.run.ts` only.
- **UI (`apps/web/src/`):**
  - `components/ui/` & `components/app-shell/`: reusable UI primitives and shell components.
  - `features/<feature>/`: feature screens with their own state, hooks, and component tests.
  - `routes/(public)/` & `routes/(app)/`: thin filesystem route wrappers rendering feature pages.
  - `lib/` & `utils/`: shared client/server helpers (`server-proxy`, `session-guard`, oRPC client).

## Cloudflare bindings & local simulation (Phase 1 spike)

Verified against `@alchemy.run/cloudflare@2.0.0-beta.88` and
`@alchemy.run/cloudflare-runtime@2.0.0-beta.88` (see [ADR-007](DECISIONS.md)):

| Binding             | Alchemy 2 API                                                    | `ServerEnv` type   | `alchemy dev` mode                     | Rollout status                                                            |
| ------------------- | ---------------------------------------------------------------- | ------------------ | -------------------------------------- | ------------------------------------------------------------------------- |
| `DB`                | `Cloudflare.D1.Database("database", ...)`                        | `D1Database`       | Local simulator (`D1.local`)           | Wired                                                                     |
| `DEDUP_KV`          | `Cloudflare.KV.Namespace("dedup")`                               | `KVNamespace`      | Local simulator (`KvNamespace.local`)  | Wired                                                                     |
| `INCIDENT_WORKFLOW` | `Cloudflare.Workflow<Params>("IncidentWorkflow", { className })` | `Workflow<Params>` | Local simulator (`Workflows.local`)    | Wire in Phase 3 when `apps/server` exports the `WorkflowEntrypoint` class |
| `AI`                | `Cloudflare.Workers.AI()`                                        | `Ai`               | Remote proxy only (`Ai.remote`)        | Wire in Phase 3/4 behind injectable interface + fake                      |
| `ARTIFACTS`         | `Cloudflare.Artifacts.Namespace("repos", { namespace })`         | `Artifacts`        | Remote proxy only (`Artifacts.remote`) | Wire in Phase 3/4 behind injectable interface + fake                      |

## Versions (Phase 0 audit)

solid-js / @solidjs/web 2.0.5 · @solidjs/router 2.0.1 · @solidjs/vite-plugin 3.0.1 (SSR,
filesystem-routing 0.5.0) · hono 5.0.3 · @orpc/\* 1.17.3 · better-auth 1.7.30 ·
drizzle-orm / drizzle-kit 1.0.0-rc.6 (relations v2) · @tanstack/solid-query 6.0.0-rc.6 ·
alchemy 2.0.0-beta.88 · evlog 2.40.1 · tailwindcss 4.3.5 · vite-plus 1.10.0 · varlock 1.26.0 ·
bun 1.5.0.

## Known risks and gaps

- Pre-release dependencies: Drizzle ORM (`rc`), Solid Query (`rc`), Alchemy (`beta`). Pin exact
  versions and upgrade deliberately.
- Workers AI and Artifacts bindings in `@alchemy.run/cloudflare@2.0.0-beta.88` use remote
  preview-session proxies in `alchemy dev` (no offline local simulator yet); keep both behind
  injectable interfaces with in-memory fakes for tests and offline development.
- `isomorphic-git` in-Worker cannot execute target-repository test suites and is bounded by the
  128 MB Workers isolate memory limit; enforce shallow `depth: 1` clones and a 25 MB repo size
  guard, and add a Cloudflare Sandbox SDK adapter later if test-verified patching is needed.
- Scaffold defaults to cross-origin auth cookies (`CORS_ORIGIN`); review auth cookie/proxy
  hardening before production.
- No test harness or CI workflows configured yet (planned for Phase 1).
