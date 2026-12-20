# Production Security & Launch Checklist

Actionable pre-launch and post-deploy verification checklist for Juryrigg on Cloudflare
Workers. Keep all secret values in your secret manager / Alchemy environment — **never**
commit real secrets, tokens, or credentials to the repository.

---

## 1. Security Audit & Invariants

- [ ] **Zero autonomous merges:** Confirmed all patch execution branches match `juryrigg/fix-*`
      and target non-default branches only; no code path pushes to `main` or merges PRs.
- [ ] **Webhook signature verification:** Both `/webhooks/cloudflare` (`X-Juryrigg-Signature`,
      `X-Webhook-Secret`, or `Authorization: Bearer`) and `/webhooks/github`
      (`X-Hub-Signature-256`) reject missing/tampered signatures with `401` using constant-time
      comparison.
- [ ] **Anti-prefetch & single-use approvals:**
  - [ ] `GET /approvals/:token` only renders confirmation HTML with `Cache-Control: no-store`,
        `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and strict CSP — zero state
        mutation and zero nonce consumption.
  - [ ] `POST /approvals/:token` verifies the HMAC-SHA256 token, consumes the single-use nonce
        in `DEDUP_KV`, and rejects replays with `409 Conflict`.
- [ ] **CSRF enforcement:** Mutating requests (`POST`/`PUT`/`PATCH`/`DELETE`) to `/rpc/*` and
      `/api/auth/*` without a trusted `Origin` matching `CORS_ORIGIN` return `403 Forbidden`.
      Only `/webhooks/*` and `/approvals/*` are exempt (each independently HMAC-authenticated).
- [ ] **Structured log redaction (`evlog`):** `EVLOG_REDACT_CONFIG` is initialized at Worker
      startup and redacts `cookie`, `set-cookie`, `authorization`, webhook signing keys/secrets,
      GitHub tokens (`ghp_*`, `github_pat_*`), Artifacts tokens, and `/approvals/<token>` URL
      segments.

---

## 2. Secrets & Least-Privilege Scopes

Configure all secrets via Alchemy / Cloudflare secret environment variables (validated by
`apps/server/.env.schema` and `packages/infra/alchemy.run.ts`):

| Variable                | Required | Requirements & Scope                                                                                                                                                                                 |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`    | Yes      | High-entropy random string (`>= 32` chars) for Better Auth session signing.                                                                                                                          |
| `GITHUB_WEBHOOK_SECRET` | Yes      | Random HMAC secret matching the GitHub repository/organization webhook configuration.                                                                                                                |
| `CF_LOGPUSH_SECRET`     | Yes      | Random HMAC/shared secret configured on the Cloudflare Logpush / Tail Worker destination.                                                                                                            |
| `APPROVAL_TOKEN_SECRET` | Yes      | Dedicated high-entropy HMAC-SHA256 key (`>= 32` chars) for approval links (distinct from auth secret).                                                                                               |
| `GITHUB_TOKEN`          | Yes      | Fine-grained PAT or GitHub App token scoped **only** to mapped repositories: `contents: write`, `pull_requests: write`. **Never** grant `administration`, branch-protection bypass, or merge scopes. |
| `CORS_ORIGIN`           | Yes      | Exact production origin of `apps/web` (e.g., `https://juryrigg.example.com`, no trailing slash).                                                                                                     |
| `APPROVAL_FROM_EMAIL`   | Yes      | Verified Cloudflare Email Service sender (`contact@ar7al.dev`).                                                                                                                                      |
| `APPROVAL_TO_EMAIL`     | Yes      | Verified recipient inbox (`abdelilah4dev@gmail.com`).                                                                                                                                                |

- [ ] Rotate any placeholder/dev secrets before first production deploy.
- [ ] Confirm `apps/server/.env` and `.alchemy/` local state files are gitignored and untracked.

---

## 3. Cloudflare Email Service Setup

- [ ] Domain `ar7al.dev` is onboarded on Cloudflare Email Service with SPF, DKIM, and DMARC
      records verified.
- [ ] Sender address `contact@ar7al.dev` is listed in `allowedSenderAddresses` in
      `packages/infra/alchemy.run.ts`.
- [ ] Destination address `abdelilah4dev@gmail.com` is verified in Cloudflare Email Service /
      Email Routing.
- [ ] Approval email base URL (`BETTER_AUTH_URL` / server Worker public URL) uses HTTPS so
      confirmation links never traverse plaintext HTTP.

---

## 4. Free-Tier Quota Guardrails

| Resource             | Free-Tier Limit                                    | Enforced Guardrail                                                                                                                                                                                        |
| -------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare Artifacts | 100 MB total · 32 MB/repo · 1,000 weighted ops/day | Diagnosis uses `repo.readFile()` (`0.01` ops/read). Shallow fork (`depth: 1`, 25 MB tree guard) + 1 write token (`0.2` ops) only after approval. Ephemeral repo deleted immediately in `finally`.         |
| Workers AI / Clef 2  | Daily neuron budget                                | Pass 0 `@cf/cloudflare/clef-2` triage uses zero output tokens and short-circuits `setup_or_config`, `transient_external`, and `not_actionable` alerts before Artifacts reads or Pass 1/Pass 2 generation. |
| KV (`DEDUP_KV`)      | Free-tier read/write limits                        | Alert-storm dedup keys use bounded TTL (with D1 active-incident fallback); approval nonces expire with token TTL.                                                                                         |
| Cloudflare Workflows | Step CPU budget                                    | `step.waitForEvent("human-approval", { timeout: "24 hours" })` consumes zero Worker CPU while awaiting approval.                                                                                          |

- [ ] Alert-storm deduplication verified in D1 + `DEDUP_KV` so repeated stack traces trigger
      only one `IncidentWorkflow` instance.

---

## 5. Deployment & D1 Migrations (Alchemy 2)

All infrastructure is managed exclusively by Alchemy 2 (`packages/infra/alchemy.run.ts`) — do
**not** introduce `wrangler.toml` / `wrangler.jsonc`.

- [ ] Run pre-deploy verification on `main`:
  ```bash
  bun install
  bun run check
  bun run test
  bun run build
  ```
- [ ] Confirm all generated Drizzle migrations exist in `packages/db/src/migrations` (never
      hand-edited).
- [ ] Confirm live `AI` and `ARTIFACTS` bindings are wired in `packages/infra/alchemy.run.ts`
      if enabling remote Workers AI + Artifacts in production.
- [ ] Deploy stack and apply D1 migrations via Alchemy:
  ```bash
  bun run deploy
  ```
- [ ] Record the deployed `server` and `web` Worker URLs from Alchemy output and update
      `CORS_ORIGIN` and GitHub/Cloudflare webhook endpoints if needed.

---

## 6. Post-Deploy Smoke Verification

- [ ] **Health check:** `GET <server-url>/` returns `200 OK`.
- [ ] **CSRF check:** `POST <server-url>/rpc/healthCheck` without `Origin` returns `403`;
      with `Origin: <CORS_ORIGIN>` returns `200`.
- [ ] **Webhook rejection check:** `POST <server-url>/webhooks/cloudflare` and
      `POST <server-url>/webhooks/github` with an invalid signature both return `401`.
- [ ] **Dashboard & auth check:** Sign in on `<web-url>`, create a service-to-repo mapping for
      a non-critical test repository, and confirm `/rpc/*` requests succeed.
- [ ] **Dry-run E2E approval check:**
  1. Send a signed synthetic exception webhook for the test repository; confirm `200` and
     incident appears in the dashboard.
  2. Confirm approval email arrives at `abdelilah4dev@gmail.com` with distinct **Approve Fix**
     and **Reject** links.
  3. Open the **Reject** link (`GET /approvals/<token>`) and verify the incident remains
     `awaiting_approval` until the form is submitted (`POST`).
  4. Submit **Reject**, verify incident transitions to `rejected` with 0 PRs created, and
     confirm re-submitting returns `409 Conflict`.
- [ ] **Live patch check (test repo):** Repeat with a synthetic patchable bug, click
      **Approve Fix**, and verify:
  - PR opened against the default branch from a `juryrigg/fix-*` branch (never merged).
  - Ephemeral Artifacts repo deleted after push.
  - Incident status updated to `patched` with `patchPrUrl` recorded.
- [ ] **Log hygiene check:** Inspect Workers Logs / `evlog` output from the smoke run and
      confirm zero raw secrets, cookies, GitHub/Artifacts tokens, or `/approvals/<token>`
      strings appear.
