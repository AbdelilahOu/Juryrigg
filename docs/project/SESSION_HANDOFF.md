# Session handoff

How to end a session so the next one (or the orchestrator) can continue without the transcript.

## Report template

Put this in the PR body or final message. Keep it under ~20 lines.

```text
Issue:     #<n> <title>
Branch:    <type>/<n>-<slug>
PR:        <url> (not merged)
Summary:   <2–3 sentences: what changed and why>
Files:     <list or "see PR">
Checks:    bun run check — pass/fail (+ tests run)
Decisions: <anything needing orchestrator approval, or "none">
Follow-ups:<out-of-scope problems found, or "none">
```

## Before handing off

- Update [ACTIVE_WORK](ACTIVE_WORK.md) if the issue's status changed.
- Record lasting choices in [DECISIONS](DECISIONS.md); architecture changes in
  [ARCHITECTURE](ARCHITECTURE.md).
- State plainly what was not done or not verified.

## Latest handoff

- **Phase 0 docs foundation:** initialized `AGENTS.md`, `CLAUDE.md`, and `docs/project/` for
  Juryrigg. Next: plan Phase 1 foundation issues in [ROADMAP](ROADMAP.md).
