Read [AGENTS.md](AGENTS.md) first: it holds the stack rules, branch naming and
definition of done. Project context lives in [docs/project/](docs/project/).

## Development workflow (mandatory)

Do not implement substantial features directly in the main session.

Every feature or bug fix must:

1. Have a GitHub issue.
2. Be implemented in an isolated sub-session/worktree.
3. Have its own feature branch.
4. Be tested and reviewed.
5. Be delivered through a GitHub PR referencing its issue.
6. Be merged only after main-session review.

The main session acts as the engineering orchestrator.
Keep its context small. Use repository documentation and concise
handoff summaries instead of carrying implementation transcripts.

Never claim an issue, branch, PR, test, or merge exists unless
the corresponding operation actually succeeded.
