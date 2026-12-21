# AGENTS.md

Instructions for every agent working in this repository. Read this first, then only the
`docs/project/` files your issue needs.

## Project

Juryrigg is an autonomous, human-in-the-loop observability and auto-fix agent built in
TypeScript on the Cloudflare stack. It monitors Workers, Pages, and GitHub PRs, diagnoses
runtime errors or broken PRs via Cloudflare Workflows, Artifacts, and Workers AI, and requests
explicit human approval (Discord/Slack/Telegram) before pushing any patch. See
[PRODUCT_OVERVIEW](docs/project/PRODUCT_OVERVIEW.md).

## Context docs

| File                                                         | Read when                       |
| ------------------------------------------------------------ | ------------------------------- |
| [ARCHITECTURE](docs/project/ARCHITECTURE.md)                 | Any code change                 |
| [DEVELOPMENT_WORKFLOW](docs/project/DEVELOPMENT_WORKFLOW.md) | Starting or finishing an issue  |
| [DECISIONS](docs/project/DECISIONS.md)                       | Before changing structure/stack |
| [ROADMAP](docs/project/ROADMAP.md)                           | Planning, picking scope         |
| [ACTIVE_WORK](docs/project/ACTIVE_WORK.md)                   | Checking what is in flight      |
| [SESSION_HANDOFF](docs/project/SESSION_HANDOFF.md)           | Ending a session                |

## Stack rules

- **Runtime:** Cloudflare Workers. Two Workers: `apps/web` (Solid SSR) and `apps/server` (Hono).
- **Clean folder structure (never dump files flat in `src/`):**
  - `apps/server/src/`: thin `index.ts` entry, `http/` (`app.ts`, `middleware/`, `routes/` for
    non-oRPC HTTP endpoints like webhooks/callbacks/downloads), `jobs/` (cron, queues,
    workflows), and `adapters/` (Cloudflare binding & external provider glue).
  - `packages/api/src/`: `routers/index.ts` mounting modular folders under `modules/<module>/`
    (`<module>.schemas.ts`, `<module>.service.ts`, `<module>.router.ts`, optional
    `<module>.ports.ts`, `<module>.test.ts`).
  - `apps/web/src/`: `components/ui/`, `components/app-shell/`, `features/<feature>/`
    (state/screens/tests), `routes/(public)/` & `routes/(app)/` (thin route wrappers), `lib/`,
    `utils/`.
- **Cloudflare pipeline:** Cloudflare Workflows (durable orchestration + `step.waitForEvent()`),
  D1/KV (incidents, dedup, service-to-repo mappings), Cloudflare Artifacts (ephemeral Git
  workspace), Workers AI (two-pass verify + patch), `isomorphic-git` or Sandbox SDK (apply +
  push).
- **Frontend:** Solid 2 (`solid-js` / `@solidjs/web` 2.x), `@solidjs/router`,
  filesystem routes in `apps/web/src/routes`, `@tanstack/solid-query`, Tailwind 4, and
  **`@ui-sdk/solid` + `@ui-sdk/core`** (pinned exact versions, never the React adapter;
  exclude `@ui-sdk/core` from Vite `optimizeDeps.exclude`; read
  `node_modules/@ui-sdk/solid/docs/llms.txt` before building interactive UI primitives).
  Solid 2 APIs only; do not copy Solid 1.x or React patterns.
- **Private API Worker:** Never expose a public subdomain or `*.workers.dev` URL for
  `apps/server`. Bind `server` to `apps/web` via a Cloudflare **Service Binding** (`API`) in
  `packages/infra/alchemy.run.ts` and proxy `/api/auth/*`, `/rpc/*`, `/webhooks/*`, and
  `/approvals/*` through `apps/web`.
- **API:** oRPC. Add procedures to routers in `packages/api`; use `publicProcedure` or
  `protectedProcedure`. Validate input with Zod. No business logic in Hono route handlers or UI.
- **Auth:** Better Auth (`packages/auth`), mounted at `/api/auth/*` on the server Worker.
- **Database:** Drizzle ORM 1.0 rc on D1 (SQLite), relations v2. Schema in
  `packages/db/src/schema`, migrations in `packages/db/src/migrations` via `bun run db:generate`.
  Never hand-edit generated migrations.
- **Infra:** Alchemy 2 (`packages/infra/alchemy.run.ts`). Do not add `wrangler.toml` / wrangler config.
- **Tooling:** Bun (package manager/runtime), Vite+ (`vp`) for dev, build, lint, fmt and task running.
- **Logging:** evlog. Do not add `console.*` in server code; never log secrets, webhook signing
  keys, GitHub/Artifacts tokens, or private source code.
- **Env:** varlock. Each app/package owns a `.env.schema`; run `bun run env:generate` after
  editing one. Never commit secrets.
- **Dependencies:** pin exact versions for pre-release packages (beta/rc). Ask before adding a
  new top-level dependency that the issue does not call for.

## Product & safety invariants

- **Zero autonomous merges:** never push to `main` or merge PRs; every repo mutation must be
  gated by explicit human approval.
- **Artifacts free-tier discipline:** use `repo.readFile()` (0.01 ops) for diagnosis; only
  shallow-fork and mint a single short-lived write token (0.2 ops) after approval; always delete
  the ephemeral Artifacts repo immediately after push (including on error paths).
- **Deduplication:** always fingerprint and deduplicate incoming alerts in D1/KV before starting
  a Workflow.

## Testing

Once the test harness is configured (Phase 1):

- Focus tests on API/oRPC procedures & domain services (`packages/api`) and web UI (`apps/web`).
  Do not add test suites for `packages/db` or `packages/infra`.
- Run `bun run test` (all tested packages) or `vp test` inside one package.
- Import test APIs from `vite-plus/test`, never from `vitest`.
- Place test files next to the code as `*.test.ts(x)`.
- Use obviously fake data in fixtures (`@example.test` emails, `test-user-*` ids, synthetic
  stack traces and webhook payloads).

## Workflow

Issue → branch → PR. One issue per branch, one PR per issue. Details in
[DEVELOPMENT_WORKFLOW](docs/project/DEVELOPMENT_WORKFLOW.md).

- Branch names: `feat|fix|refactor|docs/<issue>-<slug>`, e.g. `feat/1-infra-spike`.
- PR body contains `Closes #<issue>`, a summary, files changed, checks run and the issue's
  acceptance criteria as a checklist.
- Only the main (orchestrator) session merges, after review.
- Stay inside the issue's scope; list unrelated problems as follow-ups.
- Never claim an issue, branch, PR, test or merge exists unless the operation succeeded.

## Definition of done

- Acceptance criteria of the issue are met.
- `bun run check` passes (`vp check` + type checks). Keep `vp fmt` output.
- Tests added/updated and passing.
- No secrets or credentials in code, logs, fixtures or docs.
- Docs updated when architecture, decisions or workflow change
  (`ARCHITECTURE.md`, `DECISIONS.md`, `ACTIVE_WORK.md`).
- PR opened against `main`, not merged by the implementing session.
