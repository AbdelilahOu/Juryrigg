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
