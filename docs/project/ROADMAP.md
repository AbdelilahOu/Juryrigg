# Roadmap

Delivery phases for Juryrigg. Issues are linked as they are created.

| Phase | Theme                                               | Status      |
| ----- | --------------------------------------------------- | ----------- |
| 0     | Repository and architecture setup                   | Complete    |
| 1     | Foundation & Cloudflare bindings spike              | Complete    |
| 2     | Event ingestion, normalization & deduplication      | Complete    |
| 3     | Durable Workflow, Artifacts inspection & Workers AI | Complete    |
| 4     | Human-in-the-loop approval (Cloudflare Email)       | Complete    |
| 5     | Patch application, GitHub PR push & repo teardown   | Complete    |
| 6     | Dashboard UI, service-to-repo mapping & policies    | Complete    |
| 7     | Production readiness, security & free-tier budgets  | In progress |

## Phase 0 — complete

Initial Better-T-Stack scaffold and documentation foundation (`AGENTS.md`, `CLAUDE.md`, and
`docs/project/`). Baseline findings in [ARCHITECTURE](ARCHITECTURE.md) and
[DECISIONS](DECISIONS.md).

## Phase 1 — complete (#1)

Tracking issue: #1

- #2 (PR #6) — Spike: Alchemy support and local simulation for Cloudflare Workflows, Artifacts,
  Workers AI, and KV; selected `isomorphic-git` in-Worker over Sandbox SDK (ADR-007, ADR-008)
- #3 (PR #7) + #9 (PR #10) — Test harness: `vp test` for `packages/api` (oRPC, services, ownership),
  `apps/server`, and `apps/web` (Solid 2 UI + node middleware projects); no DB or infra test suites
- #4 (PR #8) — Auth & proxy hardening: same-origin web Worker proxy, SSR session guard,
  CSRF/origin checks, `evlog` redaction, and first-party `sameSite: "lax"` cookies
- #5 (PR #11) — CI workflow: GitHub Actions running `env:generate`, `check`, `test`, and `build`

## Phase 2 — complete (#12)

Tracking issue: #12

- #13 (PR #17) — Incident & service-to-repo mapping schema and migrations in D1 (`packages/db`)
- #14 (PR #19) — Event normalization (Cloudflare Logpush & GitHub webhooks), deterministic
  stack-trace fingerprinting, and dedup coordinator (`packages/api`)
- #15 (PR #18) — Constant-time webhook signature verification & redacted secret bindings
  (`apps/server`, `packages/infra`)
- #16 (PR #20) — `/webhooks/cloudflare` & `/webhooks/github` ingestion endpoints, D1/KV dedup
  persistence, and owner-scoped `serviceMappings` / `incidents` oRPC routers

## Phase 3 — complete (#23)

Tracking issue: #23

- #24 (PR #28) — D1 `incident_diagnoses` schema & migration (`packages/db`)
- #25 (PR #30) — Cloudflare Artifacts read-only code reader (`repo.readFile()`, 0.01 ops/read)
  driven by stack traces and PR changed-file lists (`packages/api/src/modules/artifacts/`)
- #26 (PR #29) — Workers AI two-pass pipeline: Pass 1 (verify real code bug vs transient blip)
  and Pass 2 (minimal unified diff + plain-English explanation) (`packages/api/src/modules/diagnosis/`)
- #27 (PR #31) — Cloudflare `IncidentWorkflow` (`WorkflowEntrypoint`), `INCIDENT_WORKFLOW`
  Alchemy binding, durable `step.waitForEvent()` pause, and webhook trigger (`apps/server`, `packages/infra`)
- #32 (PR #33) — Cloudflare Clef 2 (`@cf/cloudflare/clef-2`) Pass 0 triage gate in
  `IncidentWorkflow` (ADR-009)

## Phase 4 — complete (#34)

Tracking issue: #34 (ADR-010; Discord/Slack/Telegram deferred as optional future adapters)

- #35 (PR #39) — Signed single-use HMAC-SHA256 approval tokens & HTML/plain-text email builder
  (`packages/api/src/modules/approvals/`)
- #36 (PR #38) — Cloudflare `SendEmail` binding (`contact@ar7al.dev` → `abdelilah4dev@gmail.com`)
  in Alchemy 2 & server email adapter (`packages/infra`, `apps/server/src/adapters/email.ts`)
- #37 (PR #40) — Anti-prefetch `GET`/`POST /approvals/:token` callback routes delivering
  `human-approval` events to paused `IncidentWorkflow` instances & workflow email dispatch step

## Phase 5 — complete (#41)

Tracking issue: #41 (ADR-005, ADR-006, ADR-008)

- #42 (PR #45) — Pure-TS unified diff applier, non-default branch guard, single write-token
  orchestration, and guaranteed `finally` ephemeral Artifacts repo teardown
  (`packages/api/src/modules/patching/`)
- #43 (PR #46) — `isomorphic-git` in-Worker runtime, GitHub PR REST adapter, Artifacts workspace
  adapter, and redacted `GITHUB_TOKEN` binding (`apps/server/src/adapters/`, `packages/infra`)
- #44 (PR #47) — Post-approval patch execution, PR URL/commit persistence in D1 `incidents`, and
  `"patched"` transition in `IncidentWorkflow`

## Phase 6 — complete (#48)

Tracking issue: #48

- #50 (PR #52) — `user_policies` D1 schema/migration, owner-scoped `policies` oRPC router, and
  `incidents.getWithDiagnoses` (`packages/db`, `packages/api`)
- #49 (PR #53) — Solid 2 dashboard app shell, UI primitives, Service Mappings CRUD panel, and
  Policies settings form (`apps/web`)
- #51 (PR #54) — Filterable incident feed, Workflow status timeline, diagnosis & unified diff
  viewer, and thin `/dashboard*` filesystem routes wired to oRPC (`apps/web`)

## Phase 7 — Production readiness, security & free-tier budgets (#55)

Tracking issue: #55

- #56 — Free-tier quota monitoring (weighted Artifacts ops, Workers AI/Clef counts, headroom
  warnings) & owner-scoped `quotas.summary` oRPC endpoint (`packages/api/src/modules/quotas/`)
- #57 — End-to-end pipeline integration test suite (`apps/server/src/http/e2e.pipeline.test.ts`)
  & security/production launch checklist (`docs/project/LAUNCH_CHECKLIST.md`)
