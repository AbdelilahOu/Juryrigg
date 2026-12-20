# Product overview

Juryrigg is an autonomous, human-in-the-loop observability and auto-fix agent built entirely in
TypeScript on the Cloudflare stack. It continuously monitors your Cloudflare Workers, Pages, and
GitHub pull requests, diagnoses runtime errors or broken PRs in an isolated workspace, and
messages you with a verified diff for approval before pushing any code.

## Users

- Developers and teams running on Cloudflare Workers/Pages and GitHub who want automated error
  triage, root-cause verification, and approval-gated fix PRs without maintaining external
  servers.

## Core workflows (end-to-end pipeline)

1. **Ingest & normalize events:** receive Cloudflare Observability / Logpush runtime error alerts
   (unhandled exceptions, 5xx spikes) and GitHub webhooks (`pull_request`, `check_run`,
   `workflow_run` failures). Verify signatures, normalize payload (service name, stack trace,
   commit SHA, PR number), deduplicate by stack-trace fingerprint in D1/KV, and return `200 OK`
   immediately.
2. **Start a durable Workflow:** trigger a Cloudflare Workflow instance per unique incident so
   long AI inference calls and indefinite human-approval pauses consume zero idle Worker CPU.
3. **Inspect code via Artifacts API:** read only relevant files (from the stack trace or PR
   changed-files list) using the Cloudflare Artifacts binding (`repo.readFile()`, 0.01 ops/read)
   instead of cloning upfront.
4. **Verify root cause & generate patch (two-pass Workers AI):**
   - _Verify:_ confirm whether the failure is a real code bug (not a transient network blip or
     third-party outage).
   - _Patch:_ generate a minimal, targeted unified diff and a plain-English explanation.
5. **Request human approval:** send an interactive alert to Discord, Slack, or Telegram with the
   affected Worker/Pages project or PR link, root-cause summary, and proposed diff. Pause the
   Workflow with `step.waitForEvent()` until Approve or Reject is clicked.
6. **Apply patch, push & tear down:** on approval, mint one short-lived write token, create a
   shallow fork in Artifacts, apply the patch via `isomorphic-git` (or Sandbox SDK), push a
   single squashed commit to a new branch (opening a GitHub PR or pushing to the existing PR
   branch), and immediately delete the ephemeral Artifacts repo.

## Free-tier quota survival strategy

Cloudflare Artifacts' free tier caps at 100 MB total account storage, 32 MB per repo, and
1,000 weighted operations/day. Every design choice must stay comfortably below these limits:

- **API reads over Git clones:** `repo.readFile()` costs 0.01 ops (100 reads = 1 op) vs 1.0 op
  for a Git clone/fetch. Never clone or push until the human approves.
- **Shallow forks only:** zero-history shallow forks keep workspaces well under 32 MB per repo.
- **Immediate teardown:** delete the ephemeral Artifacts repo right after pushing so peak
  storage stays well below 100 MB and active repo count stays near zero.
- **Single token per run:** mint one short-lived write token (0.2 ops) per approved fix rather
  than per step.
- **Local simulation:** develop and test the loop locally at zero hosted cost.

## Security & safety guardrails

- **Zero autonomous merges:** never push to `main` or merge PRs; only propose fixes and act on
  explicit human approval.
- **Least-privilege tokens:** scope Artifacts write tokens to a single ephemeral repo with a
  short TTL; restrict GitHub App permissions to `contents: write` and `pull_requests: write` on
  designated repos.
- **Alert fatigue protection:** deduplicate errors by stack-trace fingerprint in D1/KV so traffic
  spikes cannot trigger hundreds of redundant AI runs.
- **No secret leakage:** never log webhook secrets, GitHub/Artifacts tokens, or private source
  code in wide events or alerts.

See [ROADMAP](ROADMAP.md) for delivery phases.
