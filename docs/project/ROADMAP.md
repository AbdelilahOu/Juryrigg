# Roadmap

Delivery phases for Juryrigg. Issues are linked as they are created.

| Phase | Theme                                                | Status      |
| ----- | ---------------------------------------------------- | ----------- |
| 0     | Repository and architecture setup                    | Complete    |
| 1     | Foundation & Cloudflare bindings spike               | In progress |
| 2     | Event ingestion, normalization & deduplication       | Not started |
| 3     | Durable Workflow, Artifacts inspection & Workers AI  | Not started |
| 4     | Human-in-the-loop approval (Discord/Slack/Telegram)  | Not started |
| 5     | Patch application, GitHub PR push & repo teardown    | Not started |
| 6     | Dashboard UI, service-to-repo mapping & policies     | Not started |
| 7     | Production readiness, security & free-tier budgets   | Not started |

## Phase 0 — complete

Initial Better-T-Stack scaffold and documentation foundation (`AGENTS.md`, `CLAUDE.md`, and
`docs/project/`). Baseline findings in [ARCHITECTURE](ARCHITECTURE.md) and
[DECISIONS](DECISIONS.md).

## Phase 1 — Foundation & Cloudflare bindings spike (#1)

Tracking issue: #1

- #2 — Spike: Alchemy support and local simulation for Cloudflare Workflows, Artifacts, Workers AI,
  and KV; evaluate `isomorphic-git` vs Sandbox SDK for patch/commit/push
- #3 — Test harness: API/oRPC, domain services, ownership helpers (`packages/api`), and Solid 2 UI component tests (`apps/web`); no DB or infra test suites
- #4 — Auth & proxy hardening: same-origin web Worker proxy, SSR session guard, CSRF/origin checks,
  and evlog redaction
- #5 — CI workflow: `env:generate`, lint, format, type check, tests, and build on PRs

## Phase 2 — Event ingestion, normalization & deduplication

- Incident & service-to-repo mapping schema in D1 (`packages/db`)
- Cloudflare Workers Logs / Logpush alert ingestion endpoint + signature verification
- GitHub App webhook ingestion (`pull_request`, `check_run`, `workflow_run`) + HMAC verification
- Stack-trace fingerprinting and D1/KV deduplication to prevent alert storms

## Phase 3 — Durable Workflow, Artifacts inspection & Workers AI

- Cloudflare Workflow state machine triggered per unique incident
- Cloudflare Artifacts code reader (`repo.readFile()`, 0.01 ops/read) driven by stack traces
  and PR changed-file lists
- Workers AI two-pass pipeline: Pass 1 (Verify real code bug vs transient blip) and Pass 2
  (Generate minimal unified diff + plain-English explanation)

## Phase 4 — Human-in-the-loop approval

- Notification & interactive action adapters for Discord, Slack, and Telegram webhooks
- Approval callback endpoints verifying interaction signatures and sending `step.waitForEvent()`
  signals (`approve` / `reject`) to paused Workflow instances

## Phase 5 — Patch application, GitHub PR push & repo teardown

- Single short-lived Artifacts write token minting (0.2 ops) and zero-history shallow fork
- Diff application, single squashed commit, and Git Smart HTTP push via `isomorphic-git` or
  Sandbox SDK
- GitHub App PR creation (new branch) or push to existing PR branch (never to `main`)
- Guaranteed immediate teardown of the ephemeral Artifacts repo (including on failure paths)

## Phase 6 — Dashboard UI, service-to-repo mapping & policies

- Repository & Worker/Pages service mapping management
- Incident feed, Workflow status timeline, diagnosis & diff viewer
- Notification channel configuration and per-repo guardrails

## Phase 7 — Production readiness, security & free-tier budgets

- Security audit (webhook verification, least-privilege token scopes, zero secret logging)
- Free-tier quota monitoring (Artifacts ops/storage, Workers AI neuron budget, D1 limits)
- E2E tests and launch checklist
