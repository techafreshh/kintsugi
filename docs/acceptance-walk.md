# Acceptance walk

This walk proves the issue contract end to end: the vertical slice reaches
`verified`, and every PRD deliverable maps to a command, test, or URL. Use the
automated path for deterministic evidence; use the manual compose path to
demo the same flow by hand.

## Prerequisites

- Node 22 (`package.json` engines is `>=22`).
- Postgres 16 reachable, either via `docker compose up -d db` with
  `POSTGRES_PASSWORD` exported in the shell (never commit `.env`) or via
  `DATABASE_URL`.
- Dependencies installed with `npm ci`.
- Built entrypoints (`npm run build`) before running the API, worker, web
  export, or `npm run e2e` (`npm run e2e` runs the build itself).

## Automated gate

Run the exact combined gate:

```bash
npm test && npm run e2e && npm run eval
```

Expected outcomes, all exit `0`:

- `npm test` — Vitest unit, static-contract, legacy scenario, security, and
  reliability suites pass (reliability tests skip cleanly when Postgres is
  unreachable; run them against Postgres for full evidence).
- `npm run e2e` — builds the workspace, installs Playwright Chromium, creates
  an isolated temp Postgres database, seeds the fixed demo workspace, starts
  the real built API, worker, and static web export behind one loopback
  gateway with loopback fake n8n and runner servers, and runs
  [e2e/vertical-slice.spec.ts](../e2e/vertical-slice.spec.ts),
  [e2e/guarded-routes-tour.spec.ts](../e2e/guarded-routes-tour.spec.ts), and
  the mobile button typography spec.
- `npm run eval` — prints `Pass rate: 6/6 (100%) threshold=90% PASS` and exits
  `0`.

## Vertical slice to verified

1. Ensure Postgres is reachable (`docker compose up -d db` with
   `POSTGRES_PASSWORD` exported, or `DATABASE_URL` pointing at a server).
2. Run `npm run e2e`. The `e2e` script in `package.json` builds the workspace
   first; the harness in [e2e/fixtures/stack.ts](../e2e/fixtures/stack.ts)
   then creates a temp database, runs migrations, starts the real built API
   and worker plus the static web export, and puts fake n8n and fake runner
   loopback servers in front of one gateway origin. It sets
   `KINTSUGI_MOCK_LLM: "valid"` and disables live providers, Telegram, and
   real n8n.
3. The Playwright spec drives these steps and proves the failure reaches
   status `verified`:
   - **Login:** `/login` posts `POST /api/auth/login` and lands on `/app`.
   - **Onboarding:** `/app/instances` connects an instance with
     `POST /api/instances`, shows the one-time `hook_url` and
     `webhook_secret`, and records `active` / `healthy` / `self_hosted`.
   - **Capture:** a wrong secret on `POST /hooks/:token` returns `401`; the
     signed Error Trigger post returns `200 {"ok":true,"failure_id":...,"created":true}`.
     The worker runs capture, deterministic diagnosis (`http_429` →
     `rate_limit`), and patch planning until the failure is `patched` with one
     `patch_ready` low-risk `set_retry` patch targeting `HTTP Request`.
   - **Replay:** `POST /api/patches/:id/replay` with `{"strategy":"runner"}`
     returns `202`; the fake runner receives one signed job and
     `GET /api/patches/:id/replay` returns `passed` with five passing
     assertions, one mocked call, and zero violations. The failure detail
     screen also exposes the `Queue replay` control (Runner/Test run) which
     posts to the same route and polls the report until terminal.
   - **Approval and publish:** `/app/approvals` shows the patch with
     `Replay passed`; Approve & publish posts `POST /api/patches/:id/approve`
     and publishes exactly once (`updateWorkflow=1`, `publishWorkflow=1`,
     `publishedVersionId="v2"`), marking the failure `published`.
   - **Dismiss path:** the failure detail screen (`/app/failures/[id]`) exposes
     a `Dismiss` control beside `Review in approvals`, posting
     `POST /api/failures/:id/dismiss` and replacing the detail in place with
     the returned `dismissed` status, success `Alert`, and disabled
     already-dismissed reason (disabled with read-only reason in preview;
     published/verified/rolled_back failures show their blocked reason). It is
     the UI path for patch-less refused diagnoses; covered by
     [test/web-failure-detail-dismiss.test.ts](../test/web-failure-detail-dismiss.test.ts)
     and [test/failures-api.test.ts](../test/failures-api.test.ts).
   - **Verified:** a follow-up successful execution makes
     `GET /api/failures/:id` return `status: "verified"` with
     `verified_execution_id`, `verified_at`, and `mttr_ms`, and
     `GET /api/patches/:id/verification` returns `verified: true`; the
     failure detail UI shows `verified`.
   - **Rollback path:** the published approval row exposes a Rollback button
     wired to `POST /api/patches/:id/rollback`; the endpoint republishes the
     stored snapshot version and marks patch/failure/approval `rolled_back`
     (covered by [test/approvals-api.test.ts](../test/approvals-api.test.ts)
     and [test/approvals.test.ts](../test/approvals.test.ts) plus
     [test/approvals-rollback.test.ts](../test/approvals-rollback.test.ts)).
   - **Send-back path:** pending approval rows expose one Send back button
     wired to `POST /api/patches/:id/send-back` (no duplicate Reject button);
     the documented PRD §10.2 `POST /api/patches/:id/reject` route (alias
     `/api/approvals/:id/reject`) remains the API alias for the same operation.
     It marks patch/approval `sent_back` and returns active failures to
     `diagnosed` with an `approval_sent_back` audit (covered by
     [test/approvals-api.test.ts](../test/approvals-api.test.ts),
     [test/approvals.test.ts](../test/approvals.test.ts),
     [test/approvals-rollback.test.ts](../test/approvals-rollback.test.ts),
     [test/web-approvals.test.ts](../test/web-approvals.test.ts), and
     [test/approvals-live.test.ts](../test/approvals-live.test.ts)).
   - **Artifacts:** desktop and mobile screenshots for approvals and the
     verified failure detail are written under the gitignored
     `e2e/artifacts/screenshots/` directory at 1280×720 and 390×844
     ([e2e/fixtures/screenshots.ts](../e2e/fixtures/screenshots.ts)); the
     spec also asserts zero off-origin browser requests.
4. Confirm the run ends with Playwright `1 passed` and exit code `0`.

Self-serve account creation (`POST /api/auth/register` with alias
`POST /api/auth/signup`, plus `/signup` and `/register`) and owner user
creation (`POST /api/users`) are covered by
[test/accounts-api.test.ts](../test/accounts-api.test.ts),
[test/registration.test.ts](../test/registration.test.ts),
[test/web-signup-ui.test.ts](../test/web-signup-ui.test.ts),
[test/auth-live.test.ts](../test/auth-live.test.ts), and the embedded-runtime
black-box path in [test/runtime-unified.test.ts](../test/runtime-unified.test.ts).

### Demo preview tour flow (issue #374)

Anonymous `GET /` or `GET /demo` on either static host sets the HttpOnly
`kintsugi_demo_preview` cookie plus the readable `kintsugi_session_hint`
marker. Reusing that cookie jar on `GET /app`, `/failures`, and
`/app/failures/abc` serves the authenticated shells (`200` HTML) instead of
`302 /login`: `/api/auth/me` returns the fixed demo tenant/member identity
with `preview: true`, `/api/failures` returns the three seeded demo failures,
mutations answer `403 {"error":"demo_read_only"}`, and
`POST /api/auth/logout` clears the preview, hint, and session cookies. Without
those cookies the same pages still redirect `302 /login` with
`Cache-Control: no-store`; unauthenticated *protected* `/api/*` routes still
return `401 {"error":"unauthorized"}` while unknown `/api/*` routes return
JSON `404 {"error":"not_found"}`. The flow is covered by
[test/auth-preview.test.ts](../test/auth-preview.test.ts),
[test/web-auth-shell.test.ts](../test/web-auth-shell.test.ts),
[test/web-failure-detail-preview.test.ts](../test/web-failure-detail-preview.test.ts),
and [test/runtime-unified.test.ts](../test/runtime-unified.test.ts).

#### Guarded-route visual tour coverage (issue #377)

`GUARDED_ROUTE_TOUR` in
[packages/shared/src/static-routes.ts](../packages/shared/src/static-routes.ts)
lists every guarded screen path and label: `/app`, `/failures`,
`/app/failures`, `/app/failures/unknown`, `/app/approvals`, `/instances`,
`/app/instances`, `/audit`, `/app/audit`, `/reports`, `/app/reports`, and
`/settings`. The tour starts anonymous, captures a `/login` baseline at
`1280×720` and `390×844`, then opens `/` to acquire the preview and hint
cookies before visiting every manifest route. Each capture must land on the
route (never `/login`), show the `Preview` badge and seeded ready content, have
no mobile horizontal overflow, pass PNG validation, and differ byte-for-byte
from the login baseline; the browser context also keeps `POST /api/instances`
at `403 {"error":"demo_read_only"}` and `GET /api/approvals` populated from the
seeded demo workspace. After the tour the spec asserts the captured paths
and labels exactly match all 12 manifest entries (including `/instances`,
`/app/instances`, `/audit`, `/app/audit`, `/reports`, `/app/reports`, and
`/settings`) and writes the deterministic visual-evidence bundle
`e2e/artifacts/screenshots/guarded-route-tour.json` (`routeCount: 12`, the
login baseline, and each route's path, label, desktop `1280×720` and mobile
`390×844` filenames) plus the self-contained `guarded-route-tour.html`
gallery; generation fails if a route is missing, extra, duplicated,
mislabeled, or lacks a valid PNG capture. The E2E database fixture seeds
that demo workspace with `apps/server/dist/demo/seed-cli.js`, and generated
screenshots and bundle files remain under the gitignored
`e2e/artifacts/screenshots/` directory. Covered by
[e2e/guarded-routes-tour.spec.ts](../e2e/guarded-routes-tour.spec.ts),
[e2e/fixtures/route-tour.ts](../e2e/fixtures/route-tour.ts),
[e2e/fixtures/route-evidence.ts](../e2e/fixtures/route-evidence.ts),
[test/guarded-route-tour.test.ts](../test/guarded-route-tour.test.ts), and
[test/guarded-route-tour-evidence.test.ts](../test/guarded-route-tour-evidence.test.ts).

### Manual compose path

1. Copy `.env.example` to `.env`, set `POSTGRES_PASSWORD` and a stable
   `KINTSUGI_ENCRYPTION_KEY`, then run `docker compose up --build`. Compose
   starts `db`, one-shot `migrate`, `api`, `worker`, and `web`.
2. Open the web app at `http://127.0.0.1:3000/` and probe the API at
   `http://127.0.0.1:8080/healthz` (`200 {"ok":true}`) and
   `http://127.0.0.1:8080/metrics` (Prometheus text counters). Same-origin API
   calls from the web origin are proxied: `http://127.0.0.1:3000/api/demo`
   and `http://127.0.0.1:3000/metrics` reach the API, so `/demo` loads its
   data and scrapes work through that proxy.
3. Public pages: `/`, `/docs`, `/demo`, `/bench`, `/login`, `/signup` (alias
   `/register`).
4. Create a workspace at `/signup` (`POST /api/auth/register`) or sign in at
   `/login`, then follow the authenticated routes:
   `/app` (Overview), `/app/instances` (onboarding), `/app/failures` (list),
   `/app/failures/:id` (detail with diagnosis, diff, replay, traces),
   `/app/approvals` (approve, send back, rollback, dismiss),
   `/app/audit` (or `/audit`, hash-chained audit log), `/app/reports` (or `/reports`,
   weekly report), and `/settings`. The legacy v1 dashboard remains at `/dashboard` and
   `/dashboard/events/:id`.
5. Use the same API endpoints as the automated path: `POST /api/auth/register`
   (alias `/api/auth/signup`), owner `POST /api/users`, `POST /api/instances`,
   `POST /hooks/:token`, `POST /api/patches/:id/replay`,
   `POST /api/patches/:id/approve`, `POST /api/patches/:id/send-back` (PRD §10.2
   send-back; alias `POST /api/patches/:id/reject` and `/api/approvals/:id/reject`),
   `GET /api/patches/:id/verification`,
   `GET /api/failures/:id`, and `POST /api/patches/:id/rollback`. Public
   read-only demo endpoints are `GET /api/demo` and
   `GET /api/demo/failures/:id`.
6. Optionally seed the public demo workspace with `npm run demo:seed`, then
   open `/demo` (which fetches `/api/demo` via the web-origin proxy) or query
   `/api/demo` directly to see the fixed demo failures. Opening `/` or `/demo`
   in a browser also sets the read-only demo preview cookie so `/app`,
   `/failures`, and `/app/failures/<id>` render the seeded demo workspace for
   the visual tour while mutations stay refused.

### Operator VPS smoke path

The three legacy demo scenarios ([e2e/scenario1.test.ts](../e2e/scenario1.test.ts),
[e2e/scenario2.test.ts](../e2e/scenario2.test.ts),
[e2e/scenario3.test.ts](../e2e/scenario3.test.ts)) run against the in-repo
scripted fake n8n and mock upstream. For a VPS smoke test, the operator runs
the same three chaos toggles against the deployed stack (schema drift,
transient 429/502, human-broken Code node) and records the observed statuses
in the external submission.

## PRD deliverable map

| PRD deliverable | Evidence type | Command, test, or URL |
|---|---|---|
| Error-hook capture (`POST /error-hook`, `POST /hooks/:token`) | Tests | [test/receiver.test.ts](../test/receiver.test.ts), [test/capture-webhook.test.ts](../test/capture-webhook.test.ts), [test/capture-live.test.ts](../test/capture-live.test.ts), [test/capture-runtime-contract.test.ts](../test/capture-runtime-contract.test.ts); `npm test` |
| Repair pipeline: capture, diagnosis, patch planning | Tests | [test/pipeline-capture.test.ts](../test/pipeline-capture.test.ts), [test/diagnose.test.ts](../test/diagnose.test.ts), [test/diagnose-rules.test.ts](../test/diagnose-rules.test.ts), [test/diagnose-llm.test.ts](../test/diagnose-llm.test.ts), [test/patch.test.ts](../test/patch.test.ts), [test/patch-plan.test.ts](../test/patch-plan.test.ts), [test/patchOps.test.ts](../test/patchOps.test.ts); `npm test` |
| Sandbox verification and replay | Tests | [test/sandbox-harness.test.ts](../test/sandbox-harness.test.ts), [test/sandbox-verify.test.ts](../test/sandbox-verify.test.ts), [test/replay-framework.test.ts](../test/replay-framework.test.ts), [test/replay-http.test.ts](../test/replay-http.test.ts), [test/replay-mock-proxy.test.ts](../test/replay-mock-proxy.test.ts), [test/replay-runtime-contract.test.ts](../test/replay-runtime-contract.test.ts), [test/web-failure-detail-replay-control.test.ts](../test/web-failure-detail-replay-control.test.ts); `npm test` |
| Customer-side runner and cassette proxy | Tests | [test/runner-server.test.ts](../test/runner-server.test.ts), [test/runner-local-security.test.ts](../test/runner-local-security.test.ts), [test/runner-mock-proxy.test.ts](../test/runner-mock-proxy.test.ts), [test/runner-workflow-transform.test.ts](../test/runner-workflow-transform.test.ts); `npm test` |
| Deterministic tiers and escalate-only gates | Tests | [test/tier.test.ts](../test/tier.test.ts), [test/gates.test.ts](../test/gates.test.ts); `npm test` |
| Approval, send-back (with `/reject` API alias), publish, rollback, and post-publish verification | Tests + E2E | [test/approvals.test.ts](../test/approvals.test.ts), [test/approvals-rollback.test.ts](../test/approvals-rollback.test.ts), [test/approvals-api.test.ts](../test/approvals-api.test.ts), [test/approvals-live.test.ts](../test/approvals-live.test.ts), [test/verify-prod.test.ts](../test/verify-prod.test.ts), [e2e/vertical-slice.spec.ts](../e2e/vertical-slice.spec.ts); `npm run e2e` |
| Legacy dashboard with agent traces | Tests + URL | [test/dashboard.test.ts](../test/dashboard.test.ts), [test/llm-traced.test.ts](../test/llm-traced.test.ts); `/dashboard`, `/dashboard/events/:id` |
| v2 failure, instance, and artifact APIs | Tests | [test/failures-api.test.ts](../test/failures-api.test.ts), [test/web-failure-detail-dismiss.test.ts](../test/web-failure-detail-dismiss.test.ts), [test/instances-api.test.ts](../test/instances-api.test.ts), [test/artifacts.test.ts](../test/artifacts.test.ts), [test/n8n-v2-client.test.ts](../test/n8n-v2-client.test.ts); `npm test` |
| CLI `fix` / `seed-demo` and demo seeding | Tests + CLI | [test/cli-fix.test.ts](../test/cli-fix.test.ts), [test/seedDemo.test.ts](../test/seedDemo.test.ts), [test/demo-seed.test.ts](../test/demo-seed.test.ts); `./bin/kintsugi fix <event-id>`, `./bin/kintsugi seed-demo`, `npm run demo:seed` |
| Auth, roles, tenant isolation, and abuse resistance | Tests | [test/auth-api.test.ts](../test/auth-api.test.ts), [test/registration.test.ts](../test/registration.test.ts), [test/accounts-api.test.ts](../test/accounts-api.test.ts), [test/web-signup-ui.test.ts](../test/web-signup-ui.test.ts), [test/tenant-isolation.test.ts](../test/tenant-isolation.test.ts), [apps/server/test/security/prompt-injection.test.ts](../apps/server/test/security/prompt-injection.test.ts), [apps/server/test/security/tenant-isolation.test.ts](../apps/server/test/security/tenant-isolation.test.ts), [apps/server/test/security/unauthenticated-mutations.test.ts](../apps/server/test/security/unauthenticated-mutations.test.ts), [apps/server/test/security/webhook-abuse.test.ts](../apps/server/test/security/webhook-abuse.test.ts); `npm test -- security` |
| Reliability: crash recovery, duplicate webhook, idempotent publish | Tests | [apps/server/test/reliability/capture-crash.test.ts](../apps/server/test/reliability/capture-crash.test.ts), [apps/server/test/reliability/duplicate-webhook.test.ts](../apps/server/test/reliability/duplicate-webhook.test.ts), [apps/server/test/reliability/idempotent-publish.test.ts](../apps/server/test/reliability/idempotent-publish.test.ts); `npm test -- reliability` |
| Metrics endpoint (`GET /metrics` Prometheus-style counters) | Tests + URL | [test/metrics.test.ts](../test/metrics.test.ts), [test/runtime-dispatch.test.ts](../test/runtime-dispatch.test.ts), [test/runtime-unified.test.ts](../test/runtime-unified.test.ts), [test/api-shutdown.test.ts](../test/api-shutdown.test.ts), [test/web-api-proxy.test.ts](../test/web-api-proxy.test.ts); `curl -i http://127.0.0.1:8080/metrics`, `GET /metrics` |
| Hash-chained audit log and verification | Tests + URL | [test/audit-chain.test.ts](../test/audit-chain.test.ts), [test/audit-api.test.ts](../test/audit-api.test.ts), [test/runtime-unified.test.ts](../test/runtime-unified.test.ts); `GET /api/audit`, `GET /api/audit/verify`, `/app/audit`, `/audit` |
| Weekly reports and CSV export | Tests + URL | [test/reports-domain.test.ts](../test/reports-domain.test.ts), [test/reports-api.test.ts](../test/reports-api.test.ts), [test/reports-runtime-contract.test.ts](../test/reports-runtime-contract.test.ts); `GET /api/reports/weekly`, `GET /api/reports/weekly.csv`, `/app/reports`, `/reports` |
| Dashboard overview (counters, top failing workflows, recent feed, instance switcher) | Tests + URL | [test/overview-domain.test.ts](../test/overview-domain.test.ts), [test/overview-api.test.ts](../test/overview-api.test.ts), [test/overview-live.test.ts](../test/overview-live.test.ts), [test/web-overview-ui.test.ts](../test/web-overview-ui.test.ts); `GET /api/overview`, `/app` |
| Public demo workspace | Tests + URL | [test/demo-api.test.ts](../test/demo-api.test.ts), [test/demo-live.test.ts](../test/demo-live.test.ts), [test/web-demo-ui.test.ts](../test/web-demo-ui.test.ts); `/demo`, `GET /api/demo`, `GET /api/demo/failures/:id` |
| Public landing, docs, and WorkflowBench | Tests + URL | [test/web-marketing-ui.test.ts](../test/web-marketing-ui.test.ts), [test/web-docs-ui.test.ts](../test/web-docs-ui.test.ts), [test/web-bench-ui.test.ts](../test/web-bench-ui.test.ts), [apps/web/public/bench-v0.json](../apps/web/public/bench-v0.json); `/`, `/docs`, `/bench` |
| Golden eval harness | Tests + CLI | [test/eval-harness.test.ts](../test/eval-harness.test.ts), [test/eval-bench.test.ts](../test/eval-bench.test.ts), [eval/dataset/v1/manifest.json](../eval/dataset/v1/manifest.json), [eval/README.md](../eval/README.md); `npm run eval`, `npm run bench` |
| Deployment, ops, logging, backup, restore, uptime | Tests + docs | [test/docker-compose.test.ts](../test/docker-compose.test.ts), [test/deployment-ops.test.ts](../test/deployment-ops.test.ts), [test/structured-logging.test.ts](../test/structured-logging.test.ts), [test/ops-scripts.test.ts](../test/ops-scripts.test.ts), [test/uptime-check.test.ts](../test/uptime-check.test.ts), [docs/adr/README.md](adr/README.md); `docker compose up --build`, `npm run backup`, `npm run restore:drill`, `npm run uptime:check` |
| Public repo, README, license, secrets hygiene, CI | Docs + tests | [README.md](../README.md), [LICENSE](../LICENSE), [.github/workflows/ci.yml](../.github/workflows/ci.yml), [test/readme.test.ts](../test/readme.test.ts), [test/secrets-hygiene.test.ts](../test/secrets-hygiene.test.ts); `npm test` |

## Operator-owned external steps

Per PRD §15 Appendix (Operator checklist), the operator deploys the stack to the VPS, publishes the working
demo URL, records/uploads the ≤3-minute YouTube video, and submits the Devpost
form. The repository owns the supporting assets: [PRR.md](PRR.md),
[demo-script.md](demo-script.md), [architecture.md](architecture.md), and
[case-study.md](case-study.md) (including the hackathon feedback section).
