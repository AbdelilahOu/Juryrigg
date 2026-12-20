# Development workflow

## Roles

- **Main session (orchestrator):** plans, creates issues, starts implementation sessions,
  reviews and merges PRs. Keeps its context small; does not implement features.
- **Implementation session:** one issue, one worktree, one branch, one PR. Never merges.

## Steps

1. **Issue** exists on GitHub with scope and acceptance criteria.
2. **Branch** from `main`: `feat|fix|refactor|docs/<issue>-<slug>`.
3. **Read** [AGENTS.md](../../AGENTS.md) and only the docs the issue needs.
4. **Implement** within scope. Unrelated problems become follow-up notes, not edits.
5. **Verify:**
   ```bash
   bun install
   bun run check      # vp check (lint + fmt) + type checks across the workspace
   bun run test       # test suites across the workspace (once configured)
   ```
   Keep `vp fmt` changes.
6. **Commit** with a conventional prefix (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`,
   `chore:`), push.
7. **PR** against `main`. Body: `Closes #<issue>`, summary, files changed, checks run,
   acceptance-criteria checklist, open decisions.
8. **Hand off:** update [ACTIVE_WORK](ACTIVE_WORK.md) if status changed and leave a short report
   (see [SESSION_HANDOFF](SESSION_HANDOFF.md)).
9. **Review and merge** by the main session only.

## Useful commands

| Command                | Purpose                                           |
| ---------------------- | ------------------------------------------------- |
| `bun run dev`          | All dev servers (web `:3001`, server `:3000`)     |
| `bun run dev:server`   | Server Worker only                                |
| `bun run dev:web`      | Web only (`vp dev`, proxies to `VITE_SERVER_URL`) |
| `bun run check`        | Lint, format check, type check                    |
| `bun run lint`         | `vp lint`                                         |
| `bun run format`       | `vp fmt`                                          |
| `bun run build`        | Build all packages and apps                       |
| `bun run db:generate`  | Generate Drizzle migrations                       |
| `bun run env:generate` | Regenerate varlock `env.ts` files                 |
| `bun run deploy`       | Alchemy deploy (main session / CI only)           |

## Testing

Every issue adds tests for what it changes (once the test harness is set up in Phase 1).
Testing focuses on **API/oRPC procedures, domain services (`packages/api`), and web UI (`apps/web`)**
— do not add test suites for `packages/db` or `packages/infra`:

- **Unit / service:** plain functions and domain logic tested directly in `packages/api`.
- **oRPC procedures:** in-process router client with `{ session, db }` context covering
  anonymous (`null`), unauthorized, and authorized calls.
- **Ownership:** verify that a second user cannot read or mutate another user's resources.
- **UI:** `apps/web` component tests in happy-dom with `@solidjs/testing-library`.

Run one package with `vp test` in its folder, or `vp test watch` while developing.

## Parallel sessions

Sessions running in parallel must not touch the same files. Shared docs
(`ACTIVE_WORK.md`, `DECISIONS.md`) are edited in small, append-style hunks to keep merges easy.

When launching a sub-session in a fresh git worktree via Rex (`rex new` / `rex run`), always
inspect the new pane with `rex capture -b <block-id>` right after launch: CLI agents (including
`agy`) often pause on an initial **"Do you trust this folder?"** prompt in new worktrees. Never
assume the sub-session is running until `rex capture` confirms it moved past the startup prompt;
if it is waiting on folder trust, notify the user with the Rex session/block ID.
