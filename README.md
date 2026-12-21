# Kintsugi

**Self-repairing agent for n8n** — *every break becomes a golden seam.*

Kintsugi watches failed n8n executions, diagnoses the root cause with an LLM, patches the workflow JSON, **verifies the patch by replaying the original failed payload in a sandbox**, then auto-promotes low-risk fixes or parks riskier ones for human approval. One-click revert is always available.

Built for a global AI hackathon.

[Why](#why) • [Quickstart](#quickstart) • [API](#api) • [Dashboard](#dashboard) • [Configuration](#configuration) • [Troubleshooting](#troubleshooting) • [Limitations](#limitations)

## Why

n8n workflows fail at 3am for boring, repeatable reasons — a renamed API field, a transient 429, a hand edit that broke a Code node. Kintsugi exists to close that loop automatically: every failed execution is captured, diagnosed, patched, and sandbox-verified before a human ever looks at it, with low-risk fixes promoted on their own and anything destructive parked for approval. The golden seam is the point — the repair should be visible, reviewable, and reversible.

Verified runtime: Node 22.23.4, `npm ci && npm run build && node dist/src/receiver/app.js` (or `npm start`), readiness probe `GET /healthz`. The Dockerfile pins `node:22.23.4` (builder) and `node:22.23.4-slim` (runner). `GET /` serves the v2 web shell (static export built from `apps/web`); the legacy htmx dashboard lives at `GET /dashboard`.

## Quickstart

1. `git clone https://github.com/techafreshh/kintsugi.git && cd kintsugi`
2. `npm ci`
3. `npm run build`
4. `node dist/src/receiver/app.js`
5. `curl -i http://127.0.0.1:8080/healthz`
   - Expect HTTP 200 with body exactly `{"ok":true}`.
6. `./bin/kintsugi worker`
   - Run in a second terminal; starts the repair-loop poller against the same store.
7. `N8N_BASE_URL=https://n8n.example.com N8N_API_KEY=... ./bin/kintsugi seed-demo`
   - Installs the demo workflows; prints exactly two lines (`demo <id>`, `error-trigger <id>`).
8. `cp .env.example .env` and set `POSTGRES_PASSWORD` in `.env`, then `docker compose --profile dev up --build`
   - All-in-one demo instead of steps 4-7: receiver API, worker, mock upstream, plus n8n; the `db` service requires the explicit `POSTGRES_PASSWORD`.

## Workspace baseline (v2)

The repo is an npm workspace: `packages/shared` (framework-free contracts), `packages/core` (pure domain modules, with legacy `src/` paths re-exported as shims), `apps/server` (v2 API + Postgres migrations), `apps/web` (Next.js App Router shell), and `runner` (customer-side replay runner). The legacy v1 receiver, CLI, dashboard, and tests stay supported unchanged.

- `docker compose up -d db` starts Postgres 16 on `127.0.0.1:5432` (db/user `kintsugi`, requires `POSTGRES_PASSWORD` in `.env` — there is no hardcoded default password; overridable via `POSTGRES_*` and `DATABASE_URL`).
- `npm run migrate` applies pending SQL files in `apps/server/migrations` in order, records them in `schema_migrations`, and reports pending count (idempotent: a second run prints `applied 0 migration(s), 0 pending migrations`).
- Tenant isolation: `0002_tenant_schema.sql` creates `tenants` plus `users`, `sessions`, `instances`, `workflows`, `failures`, `diagnoses`, `patches`, `replays`, `approvals`, `audit_events`, and `usage_counters` with `tenant_id`, enables and forces RLS with `current_setting('app.tenant_id', true)::uuid` policies, and creates the `kintsugi_app` role; `withTenant` sets the tenant per transaction and `createTenantRepository` scopes reads/writes to it (proved by `test/tenant-isolation.test.ts` / `npm test -- tenant-isolation`).
- `npm run start:api` serves the v2 API on `PORT` (default `8080`); `GET /healthz` returns `200 {"ok":true}` without touching Postgres.
- Public demo workspace (issue #109): `npm run demo:seed` (alias `npm run seed:demo`) idempotently upserts a fixed `demo` tenant with one instance and three realistic failures, diagnoses, patches, and replay reports after migrations; reruns keep fixed ids and counts stable. `GET /demo` serves the public read-only demo screen (`Demo data` banner, sample failure list, inline detail preview) without a session and renders no mutation controls. The public read-only JSON endpoints are `GET /api/demo` and `GET /api/demo/failures/:id` (safe projections with no tenant id, artifact keys, audit summary, or traces; `404 {"error":"not_found"}` when demo data is absent, non-GET methods `405 {"error":"method_not_allowed"}`, and authenticated mutations for the demo tenant `403 {"error":"demo_read_only"}`).
- Artifact storage (issue #88): `ArtifactStore` under `apps/server/src/artifacts/` writes captured payloads, snapshots, and replay logs to `KINTSUGI_ARTIFACTS_DIR` (blank means `<cwd>/data/artifacts`) under opaque tenant-prefixed keys `tenant/<tenant_id>/<artifact_id>`. `GET /api/artifacts/:id` requires a session and streams only the caller tenant's artifact (`404` JSON for another tenant's id or unknown id). `npm run retention` deletes artifacts older than `KINTSUGI_ARTIFACT_RETENTION_DAYS` (default `30`) and prints JSON counts `{scanned, deleted, kept, cutoff, retentionDays}`.
- Instance onboarding (issue #89): `GET/POST /api/instances`, `GET/DELETE /api/instances/:id`, and `POST /api/instances/:id/rotate-key` require a session cookie and scope to its tenant. Creating an instance encrypts the n8n API key with AES-256-GCM envelope encryption (`KINTSUGI_ENCRYPTION_KEY`, key id, AAD `<tenant_id>:<instance_id>`), probes `GET <base_url>/api/v1/workflows?limit=1` with `X-N8N-API-KEY` to record `deployment_type` (`cloud`/`self_hosted`) and `scopes`, and returns `201` with `id`, `created:true`, `hook_url`, `webhook_token`, and `webhook_secret` once (only SHA-256 hashes are stored). Rotation replaces the encrypted key and secret hash, and `DELETE` soft-disconnects (`status: "disconnected"`) and revokes the hook token (`404`). `0005_instances.sql` adds the credential/health columns.
- Error-hook capture (issue #90): `POST /hooks/:token` requires `x-kintsugi-secret`, enforces the payload cap (`KINTSUGI_HOOK_MAX_BYTES`, default 1 MiB) and a per-instance fixed-window rate limit (`KINTSUGI_HOOK_RATE_LIMIT` / `KINTSUGI_HOOK_RATE_WINDOW_MS`, defaults 60 / 60000 ms), parses Error Trigger JSON, persists one tenant-scoped `failures` row per `(instance_id, execution_id)` (enforced by the partial unique index in `0006_capture.sql`), writes the raw request text under `tenant/<tenant_id>/<failure_id>`, and enqueues one durable `capture` job keyed `<failure_id>:capture:0`. Responses: `200 {"ok":true,"failure_id":"<uuid>","created":<bool>}` (`created:false` on duplicate posts with no second artifact or job), `401` wrong/missing secret, `404` unknown/revoked token, `400` malformed JSON, `413` oversize, `429` rate limited with `Retry-After`. Modules live in `apps/server/src/capture/`, `api/hooks.ts`, and `db/capture-repository.ts`.
- n8n API client (issue #91): `apps/server/src/n8n/` provides the typed `N8nClient` for execution-with-data (`GET /api/v1/executions/{id}?includeData=true`, optional `ignoreDataSizeLimit=true`), workflow get/update, publish with `versionId`, publication status, history, version, and current-version reads. Responses are zod-validated (`N8nSchemaError` on missing/invalid fields), HTTP 429 retries use bounded exponential backoff with clamped `Retry-After` (`maxRetries` defaults to 3), writes send a caller-owned `Idempotency-Key` header (`idempotencyHeader` configurable, replayed across retries), and stored instance API keys decrypt only in memory via `createInstanceN8nClient` and never appear in logs, errors, or serialization.
- Capture pipeline (issue #92): the durable worker consumes queued `capture` jobs, resolves the tenant instance's decrypted n8n client, fetches execution data (`includeData=true`) and workflow JSON (falling back to execution-embedded workflow data), drops every `credentials` key at every depth, redacts known credential patterns and high-entropy secrets, sanitizes invisible/homoglyph characters, and stores deterministic tenant-prefixed artifacts: the raw hook artifact is overwritten redacted under `artifact_key` (`tenant/<tenant_id>/<failure_id>`), plus derived `<failure_id>-payload`, `<failure_id>-execution`, `<failure_id>-workflow`, and `<failure_id>-timeline` objects. `0007_pipeline_capture.sql` adds `payload_object_key`, `timeline jsonb`, `timeline_object_key`, `execution_object_key`, `workflow_object_key`, and `capture_completed_at`; completion transitions the failure from `new` to `diagnosing` once in a locked tenant transaction with one `audit_events` `status_transition` row (timeline JSON is an array of `{name, type, status, items_in, items_out, error_message}` nodes), and duplicate deliveries return `already_captured` without new writes or side effects. Modules live in `apps/server/src/pipeline/` and `apps/server/src/security/redact.ts`/`sanitize.ts`.
- Failure API and lifecycle (issue #93): `GET /api/failures` lists the session tenant's failures with `status`, `instance`, `workflow`, and inclusive date-range filters (aliases such as `from`/`to`, `since`/`until`, `created_after`/`created_before`) and exposes a deterministic `fingerprint` derived from workflow id, last executed timeline node, and normalized error class (latest diagnosis class, then payload error class, then error message). `GET /api/failures/:id` adds `fingerprint`, latest `diagnosis`, `patches`, `replays`, and `audit_summary` (`total`, `latest_at`, newest-first `events`) while returning JSON `404` for malformed, unknown, or cross-tenant ids. `POST /api/failures/:id/dismiss` sets `dismissed` idempotently, writes one `audit_events` `status_transition`, and returns the updated failure; `POST /api/failures/:id/transition` (with `PATCH /api/failures/:id` and `POST /api/failures/:id/status` aliases) enforces the lifecycle state machine, returning `409 {"error":"invalid_transition","from":...,"to":...}` (or `stage_not_owner`) for edges or stages that do not own the transition. `0008_failures_api.sql` widens `failures.workflow_id` to text and adds filter/detail indexes; claim and capture completion persist workflow ids. Modules live in `apps/server/src/failures/`, `api/failures.ts`, and `db/repositories/failures.ts`.
- Deterministic diagnosis rules (issue #94): `apps/server/src/pipeline/diagnose-rules.ts` classifies HTTP 401/403 as `credential_or_permission`, 429 as `rate_limit`, 422 as `field_mapping_or_schema`, expression/property errors as `expression_error`, missing/empty data as `missing_data`, HTTP network codes as `network_error`, and node-type heuristics for Set/Code/IF/Merge nodes; `evidence.ts` builds exact `{kind,node,path,quote}` pointers (for example a 422 `node_output` pointer naming the failing node and quoting the response body). Each diagnosis persists `rule_hits`, `failure_class`, `root_cause`, `confidence`, and `evidence` (`0009_diagnosis_rules.sql`), the capture worker continues into deterministic diagnosis after capture (including duplicate `already_captured` jobs), and conclusive diagnoses transition `diagnosing` → `diagnosed` with one `audit_events` `status_transition` (`stage: "diagnosis"`) without any LLM call. Inconclusive runs persist the diagnosis row but leave the failure in `diagnosing`. `POST /api/failures/:id/diagnose` runs the deterministic rules for an authenticated tenant's `diagnosing` failure and returns the refreshed detail (`404` unknown/cross-tenant, `409` non-diagnosing status, idempotent `200` when already diagnosed).
- LLM diagnosis stage (issue #95): `apps/server/src/llm/` defines the framework-free `LLMPort` (`complete(prompt)` raw completion), deterministic `MockLLM` selected by `KINTSUGI_MOCK_LLM` (scenario aliases `MOCK_LLM_SCENARIO`/`KINTSUGI_MOCK_LLM_SCENARIO`/`LLM_MOCK_SCENARIO` with `invalid-json` and `missing-root-cause`, raw override `MOCK_LLM_RESPONSE`), and lazy pi-ai OpenRouter/DeepSeek adapters selected by `LLM_PROVIDER` + key (off otherwise). `apps/server/src/pipeline/diagnose-llm.ts` runs only when deterministic rules are inconclusive: it builds a compact workflow view + failing node input/output/error/timeline/payload prompt inside one escaped `<data>...</data>` boundary with a fixed never-follow-directives instruction, scrubs redacted credentials/secret values, validates the raw JSON against the strict schema `{failure_class, root_cause, affected_nodes, confidence, evidence, recommended_fix, complex}`, resolves every evidence pointer against collected rule evidence, and persists a tenant-scoped `llm_traces` row (`model`, `mode`, `duration_ms`, `tokens_in`, `tokens_out`, `cost`, `prompt`, `response`, `parsed_verdict`, `error`). Accepted verdicts persist one `diagnoses` row with `model` and evidence and transition `diagnosing` → `diagnosed`; invalid JSON/missing `root_cause`/unresolved evidence writes an error trace and leaves the failure in `diagnosing` with no accepted row; `0010_llm_diagnosis.sql` adds the diagnosis verdict columns and forced-RLS `llm_traces` table. `GET /api/failures/:id/traces` (alias `/llm-traces`) returns `{traces, llm_traces}`, and failure detail includes both.
- Patch planning (issue #96): `POST /api/failures/:id/patch` (aliases `/patch-plan`, `/plan-patch`, `/patches`; optional body `{"ops":[...]}` or `{"plan":{"ops":[...]}}`) plans minimal allowlisted patches (`set_parameter`, `set_expression`, `set_retry`, `set_on_error`) over the affected nodes only, validates every path resolves, rejects node renames/out-of-scope changes/unexplained diffs, and labels risk `low` (value/expression/retry/continue onError), `medium` (logic/IF/Code or diff ≥ 5 lines), or `high` (stopWorkflow/refusal). Unsafe diagnoses return `200 {status:"refused", refusal_reason, ...}` with no patch row for `credentials`, `data_table`, `trigger_node` (trigger/webhook nodes), `destructive_external`, and `workflow_rewiring`; rejected plans return `200 {status:"rejected", reason, ...}` with no writes. Successful plans persist one `patches` row (`status:"patch_ready"`, `risk_level`) plus rich ops/diff/changed-node JSON, transition `diagnosed → patching → patched` with audit rows, and return `{ok:true, status:"patch_ready", failure_status:"patched", risk_level, patch, patches, ops, diff, result}`; malformed JSON `400`, unknown/cross-tenant `404`, non-plannable status `409`. `0011_patch_planning.sql` adds `patches.risk_level` and `failures.patch_refusal_reason`. Modules live in `packages/core/src/patchOps.ts`, `packages/core/src/workflowDiff.ts`, and `apps/server/src/pipeline/patch-{generate,rules,validate,evaluate,service}.ts`.
- `npm run worker` runs the foreground v2 durable worker (after `npm run build`) against `DATABASE_URL`: pg-boss owns the `skeleton`, `capture`, and `dead-letter` queues (wiring in `apps/server/src/queue/`, handlers in `apps/server/src/worker/handlers/`; the `capture` queue is defined and warmed by the API and consumed by the foreground worker via the issue #92 capture pipeline). Enqueue is idempotent on `failure_id:stage:attempt` through the `queue_idempotency` ledger committed with the job insert, retries/backoff follow `QUEUE_RETRY_*`, exhausted jobs move to `dead-letter` and record a `dead_letter_jobs` row (`job_name`, `failure_count`, `retry_count`, error, payload), and skeleton side effects are recorded once per key in `queue_side_effects`. `0004_queue.sql` adds these unscoped queue tables; pg-boss installs and migrates its own `pgboss` schema on worker startup.
- Public landing and docs (issue #110): `/` serves the public Kintsugi Cloud landing page with links to `/demo`, `/bench`, `/docs`, and `/login`; `/docs` serves the static quickstart (`Create an n8n API key`, `Onboard an instance`, `Import the Error Workflow`, `Send a test failure`, `Verify the connection`), architecture overview, and environment variable names without values. The authenticated Overview lives at `/app`, and public routes render without the auth shell.
- `npm run dev:web` (alias `npm run dev`) serves the Next.js app on `PORT` (default `3000`) at `/`: public landing at `/`, public docs at `/docs`, public demo at `/demo`, and the authenticated app shell with the inbox-first navigation (Overview at `/app`, Failures, Instances, Audit, Reports, Settings) behind the session guard. The web origin also answers the non-UI readiness probe `GET /healthz` → `200 {"ok":true}`.
- `npm run build` exports the web app statically into `dist/public/`, which the receiver (`node dist/src/receiver/app.js`, `kintsugi api`, `npm start`) hosts at `/` alongside the v1 JSON API — so the receiver port itself shows the v2 shell (with `/dashboard` keeping the legacy htmx page). `npm run start:web` serves the same export standalone via `apps/web/scripts/serve-export.mjs`.
- UI stack: Tailwind CSS v4 + coss (shadcn family) primitives in `apps/web/components/ui/`, recorded in `docs/UI_LIBRARY.md`; `DESIGN.md` is the visual source of truth and `AGENTS.md` records folder responsibilities and budgets.
- Browser E2E (issue #112): `npm run e2e` builds the workspace, installs Playwright Chromium, creates an isolated temp Postgres database from `DATABASE_URL`/`POSTGRES_*`, starts the real built API, worker, and static web export behind one loopback gateway with deterministic loopback fake n8n and runner servers, and runs `e2e/vertical-slice.spec.ts` (login → instance onboarding → signed `POST /hooks/:token` → capture/diagnosis/patch → runner replay → approve/publish → verified follow-up). It writes 1280×720 and 390×844 screenshots for the approvals and failure detail screens under `e2e/artifacts/screenshots/`. Requires Postgres reachable (for example `docker compose up -d db`).
- Customer-side replay runner (issue #99): `runner/` is a standalone HTTP server + one-shot CLI (`npm run start:runner`, `npm run runner -- run --token <signed-token> [--job <json>]`) with endpoints `GET /healthz` and `POST /jobs` (aliases `/run`, `/replay`). The server signs short-lived HS256 job tokens with `KINTSUGI_RUNNER_TOKEN_SECRET` (`apps/server/src/replay/runner-client.ts`), and the worker dispatches signed jobs through the replay strategy seam when `KINTSUGI_RUNNER_URL` is set. The runner rejects tampered/expired tokens with `401` before any sandbox work, starts an ephemeral n8n container (`--network none`, read-only rootfs, tmpfs home/tmp, CPU/memory/pids/time caps, dummy credentials) when a Docker daemon is available, falls back to a deterministic loopback-only local executor otherwise, routes outbound HTTP nodes only through the cassette mock proxy (unmatched URLs become `599` violations, never live egress), returns a report with outcome and node-level results, and always removes ephemeral containers/files after completion or failure. Kintsugi-hosted server code never mounts a host container-runtime socket; that access is only ever held by the customer-run runner process.

## Architecture

```text
n8n Error Trigger
       │  POST /error-hook
       ▼
src/receiver/app.ts ──► src/store/store.ts ──► repair event persisted
       │                        ▲
       │ live htmx dashboard    │ worker repair loop
       │ + JSON API feed        │ src/orchestrator/
       │ + approve/reject/      │   orchestrator.ts + worker.ts
       │   revert (token-gated) ▼
       ▼                        │
   live dashboard page    detect → diagnose → patch → sandbox verify
   + fragments            (view)  (LLM)      (code)  (src/sandbox/)
                                                     │
                              ┌──────────────────────┘
                              ▼
                    src/pipeline/tier.ts  →  FLAG-ONLY / APPROVE / AUTO-PROMOTE
                    src/pipeline/gates.ts →  escalate-only gates
                              │
                    ┌───────────┴───────────┐
                    ▼                       ▼
              auto-promote            approve → human (dashboard / Telegram)
              (patch applied,                │
               revert available)              ▼
                                   src/receiver/app.ts revert
```

How it works: every failed execution lands in the store via `POST /error-hook`. The worker loop picks the event up, builds a credential-free workflow view, asks the LLM for a diagnosis and a minimal patch (affected nodes only, resolvable paths, exact-diff checked), replays the captured payload through a sandbox copy of the workflow, and verifies the result. The deterministic tier classifier then decides: safe, verified patches auto-promote; anything touching code, logic, credentials, or external effects parks in `awaiting-approval` for a human; doubt always escalates. A baseline snapshot is kept so any promoted change can be reverted.

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/healthz` | Readiness probe → `200 {"ok":true}` |
| `GET` | `/api/demo` | Public read-only demo overview (no session required): `200 {ok:true,tenant:{slug,name},failures:[...]}` safe projections, `404 {"error":"not_found"}` when the demo tenant/data is missing, non-GET → `405 {"error":"method_not_allowed"}` |
| `GET` | `/api/demo/failures/:id` | Public read-only demo failure detail preview (no session required): `200` with safe failure/diagnosis/patch/replay fields (no tenant id, artifact keys, audit summary, or traces), `404 {"error":"not_found"}` for unknown ids or missing demo data, non-GET → `405 {"error":"method_not_allowed"}` |
| `POST` | `/error-hook` | n8n Error Trigger entry; persists the event, idempotent per execution id → `200 {"ok":true,"event_id":"<id>","created":<bool>}` (repeat posts return `created:false`) |
| `GET` | `/repair-events` | Feed list; optional `?status=` filter → `200 {"events":[...]}` |
| `GET` | `/repair-events/:id` | Detail: event plus `tier` and `verification` blocks; unknown id → `404` |
| `POST` | `/repair-events/:id/approve` | Promote the parked fix; token-gated (`401` without `Authorization: Bearer <token>` when `DASHBOARD_TOKEN` is set) |
| `POST` | `/repair-events/:id/reject` | Reject the parked fix; token-gated |
| `POST` | `/repair-events/:id/revert` | Restore the baseline snapshot; token-gated |
| `POST` | `/telegram/webhook` | Telegram approval callbacks; `200 {"ok":true}` on valid updates (400 on malformed JSON; orchestrator failures still answer 200 so Telegram does not retry) |
| `GET` | `/` | v2 Next.js web shell (static export served from `dist/public` / `apps/web/out`): public landing at `/`, public `/docs` quickstart and `/demo`, authenticated Overview at `/app` plus the nav routes; `GET /healthz` still wins as `200 {"ok":true}` |
| `GET` | `/dashboard` | Legacy server-rendered htmx dashboard (`renderIndex`): metrics chips, event feed, detail pane |
| `GET` | `/dashboard/feed` | Feed fragment: one status-pill per event, htmx-swapped into the dashboard (`renderFeed`; `no events yet` when empty) |
| `GET` | `/dashboard/events/:id` | Detail fragment: diagnosis, side-by-side workflow diff, verification log, agent-trace timeline, Approve/Reject/Revert buttons (`renderDetail`; unknown id → `404`) |
| `GET` | `/api/artifacts/:id` | Authenticated v2 artifact stream: requires a session cookie (`401` without one), streams only the caller tenant's artifact bytes (`404` JSON when absent or belonging to another tenant) |
| `GET` | `/api/failures` | Authenticated tenant-scoped failure list → `200 {"failures":[...]}` with deterministic `fingerprint`; supports `status`, `instance`, `workflow`, and date-range filters (invalid date → `400`) |
| `GET` | `/api/failures/:id` | Authenticated v2 failure detail for the session tenant → `200` with `status`, `payload_object_key`, node `timeline`, artifact keys, redacted payload, `fingerprint`, `diagnosis` (`failure_class`, `root_cause`, `confidence`, `rule_hits`, `evidence`, `evidence_pointers`, `model`, `mode`, `affected_nodes`, `recommended_fix`, `complex`), `patches`, `replays`, `traces`/`llm_traces`, and `audit_summary`; malformed/unknown/cross-tenant id → `404` JSON |
| `GET` | `/api/failures/:id/traces` | Authenticated tenant-scoped LLM trace list (alias `GET /api/failures/:id/llm-traces`) → `200 {"traces":[...],"llm_traces":[...]}` with `model`, `mode`, `duration_ms`, `tokens_in`, `tokens_out`, `cost`, `prompt`, `response`, `parsed_verdict`, and `error`; unknown/malformed/cross-tenant → `404`, unauthenticated → `401` |
| `POST` | `/api/failures/:id/dismiss` | Set the failure status to `dismissed` idempotently with one audit transition → `200 {ok:true,...detail}`; unknown/malformed/cross-tenant id → `404` |
| `POST` | `/api/failures/:id/diagnose` | Run deterministic diagnosis rules on a tenant-scoped `diagnosing` failure, then the LLM diagnosis stage when rules are inconclusive and a provider/mock is active → `200 {ok:true,...detail}` (conclusive or accepted LLM verdicts become `diagnosed`; inconclusive/unavailable/off runs persist the rule row, and rejected LLM output writes an error trace with no accepted diagnosis); unknown/malformed/cross-tenant id → `404`; non-`diagnosing` status → `409 {"error":"invalid_transition","from":...,"to":"diagnosed"}` |
| `POST` | `/api/failures/:id/patch` | Plan and validate a minimal patch for a tenant-scoped `diagnosed`/`patching` failure (aliases `/patch-plan`, `/plan-patch`, `/patches`; optional `ops`/`plan` body) → `200 {ok:true,...detail,status:"patch_ready"|"refused"|"rejected",failure_status,risk_level,reason,refusal_reason,patch,patches,ops,diff,result}`; refusal/rejection write no patch row; malformed JSON → `400`, unknown/malformed/cross-tenant → `404`, non-plannable status → `409` |
| `POST` | `/api/patches/:id/approve` | Owner-only approve & publish (alias `/api/approvals/:id/approve`): stores snapshot artifact + pre-publish audit before `PUT` (`publishIfActive=false`), publish with new `versionId`, and publication-status check → `200 {ok:true,status:"published",snapshot_artifact_key,snapshot_version_id,published_version_id,published_at,publication_status,patch,...}`; n8n 409 → `409 {"error":"publish_conflict","message":"<n8n message + reason>",...}` with no published status; invalid status/replay/instance → `409`; other upstream → `502`; no session → `401` |
| `POST` | `/api/patches/:id/rollback` | Owner-only rollback (alias `/api/approvals/:id/rollback`): republishes the snapshot version (fetching the unredacted version body via `getWorkflowVersion` before any fallback `PUT`) and marks patch/failure/approval `rolled_back` → `200 {ok:true,status:"rolled_back",restored_version_id,published_version_id,rolled_back_at,...}`; missing snapshot/invalid status/conflict → `409` JSON with `message`; unavailable snapshot version body → `502` with `message` carrying `snapshot_version_unavailable` |
| `POST` | `/api/patches/:id/send-back` | Owner-only send-back (aliases `/send_back`, `/sendback`, `/request-changes`, approvals aliases) → `200 {ok:true,status:"sent_back",patch_status,failure_status,...}`; terminal published/verified → `409` |
| `POST` | `/api/patches/:id/dismiss` | Owner-only dismiss (approval alias) → `200 {ok:true,status:"dismissed",patch_status:"dismissed",failure_status:"dismissed",...}` |
| `GET` | `/api/approvals` | Authenticated approval queue → `200 {ok:true,approvals:[...],queue:[...]}` with patch/approval/replay/snapshot/publish/rollback/verification/MTTR fields |
| `GET` | `/api/patches/:id` | Authenticated serialized patch/approval context (alias `GET /api/approvals/:id` resolves either id) → `200`; unknown/malformed/cross-tenant → `404` |
| `POST` | `/api/patches/:id/verify` | Authenticated post-publish verification poll (aliases `/verify-prod`, `/verify-production`, `/verification`, `/verify-poll`, `/api/verify-prod/:id`, and `POST /api/verify-prod` with `{patch_id}`) → `200 {ok:true,status:"verified",verified:true,mttr_ms,mttr_seconds,verified_at,execution_id,...}` or `200 {status:"pending",verified:false,expired,...}`; non-published → `409`; upstream → `502` |
| `GET` | `/api/patches/:id/verification` | Authenticated verification state read (aliases `/verify-prod`, `/api/verify-prod/:id`) → `200` verified/pending shape; unknown → `404`; non-published → `409` |
| `GET` | `/api/audit` | Authenticated tenant-scoped audit event list (newest-first) → `200 {ok:true,events:[...],audit_events:[...]}` with `actor`, `action`, `target`, `payload`, `before_hash`, `after_hash`, `prev_hash`, `hash`, `created_at`, and `timestamp`; no session → `401` |
| `GET` | `/api/audit/verify` | Authenticated recomputation of the caller tenant's audit hash chain → `200 {"valid":true}` or `200 {"valid":false,"first_broken_id":"<id>"}`; no session → `401` |
| `GET` | `/api/reports/weekly` | Authenticated tenant-scoped weekly report → `200` JSON with `failures`, `fix_rate`, `fix_rate_percent`, `mttr_minutes`, `mttr_ms`, `replay_accuracy`, `replay_accuracy_percent`, `top_workflows`, and `weeks`; no session → `401 {"error":"unauthorized"}` |
| `GET` | `/api/reports/weekly.csv` | Authenticated tenant-scoped weekly CSV export → `200` with `Content-Type: text/csv`, `Content-Disposition: attachment; filename="weekly-report.csv"`, stable header `week,failures,fix_rate,mttr_minutes`, and newest-first ISO-week rows (zero current-week row when empty); no session → `401` JSON |
| `POST` | `/api/failures/:id/transition` | Apply a stage-owned lifecycle transition (aliases: `PATCH /api/failures/:id`, `POST /api/failures/:id/status`) → `200` updated detail; illegal or wrong-stage transition → `409 {"error":"invalid_transition"|"stage_not_owner","from":...,"to":...}` |
| `GET` | `/api/instances` | Authenticated v2 instance list for the session tenant → `200 {"instances":[...]}` (public fields only) |
| `POST` | `/api/instances` | Onboard an instance with `label`, `base_url`, and `api_key` → `201` with `id`, `created:true`, `hook_url`, one-time `webhook_token`/`webhook_secret`, probe-recorded `deployment_type`/`scopes`; malformed input → `400` |
| `GET` | `/api/instances/:id` | Authenticated instance detail (`deployment_type`, `scopes`, health metadata); unknown/malformed/cross-tenant id → `404` JSON |
| `POST` | `/api/instances/:id/rotate-key` | Replace the encrypted API key (optional body `api_key`) and webhook secret → `200 {id, rotated:true, webhook_secret}`; old secret stops validating |
| `DELETE` | `/api/instances/:id` | Soft-disconnect and revoke webhook credentials → `200 {ok:true, id, status:"disconnected"}`; old hook token → `404` |
| `POST` | `/api/instances/:id/test-failure` | Authenticated synthetic test failure for an active instance via the capture intake seam → `200 {"ok":true,"failure_id":"<uuid>","created":<bool>}`; unknown/malformed/cross-tenant → `404`; disconnected → `409 {"error":"instance_inactive"}` |
| `POST` | `/hooks/:token` | Public error-hook capture requiring `x-kintsugi-secret` → `200 {"ok":true,"failure_id":"<uuid>","created":<bool>}` (`created:false` duplicate), `401` wrong/missing secret, `404` unknown/revoked token, `400` malformed/invalid JSON, `413` oversize payload, `429` rate limited (`Retry-After`) |

Contract notes: unknown routes return JSON `404` (never 5xx); malformed JSON bodies return `400` (never 500, never hang). Detail responses alias the wire status `awaiting-approval` to `awaiting_approval` and the classifier tier `auto-promote` to `auto`. The detail `verification` block is `{ok, strategy, rowCount, provenance, reason}` — `ok` is true exactly when a `verified` verdict exists for the event.

## Dashboard

`GET /` on the receiver port serves the public Kintsugi Cloud landing page from the static Next.js export of `apps/web` (built by `npm run build` into `dist/public/`, override with `KINTSUGI_WEB_ROOT`), with public `/docs`, `/demo`, and `/login` routes; the authenticated Overview lives at `/app` with the Overview / Failures / Instances / Audit / Reports / Settings navigation. The web shell is dark-theme Tailwind CSS v4 + coss primitives; see `DESIGN.md`. Its document head carries the canonical lowercase product token as `<meta name="application-name" content="kintsugi">` (display brand stays `Kintsugi`), so the `GET /` body always includes `kintsugi`.

The legacy server-rendered htmx dashboard stays supported at `GET /dashboard` (`renderIndex` in `src/receiver/dashboard.ts`, wired in `createApp`): metrics chips (totals by status and tier), an event feed of status pills, and a detail pane. The feed auto-loads from `GET /dashboard/feed`, and clicking a pill swaps in `GET /dashboard/events/:id` — diagnosis text, side-by-side before/after workflow diff, sandbox verification log, per-event agent-trace timeline (from `llm_traces`), and Approve/Reject/Revert buttons that POST to the token-gated action endpoints.

> [!NOTE]
> The feed and dashboard fragment routes are publicly viewable. Only the approve/reject/revert mutations require `Authorization: Bearer <token>` matching `DASHBOARD_TOKEN` when it is set (unset means open for local use).

## Tiers

Deterministic risk classification from the judge verdict alone (`src/pipeline/tier.ts`); the four gates (`src/pipeline/gates.ts`) are escalate-only — an LLM suggestion to lower a tier is ignored and recorded as `overruled: true`.

| Tier | Meaning |
|---|---|
| `flag-only` | Observe only. No patch is proposed or applied (for example auth/credential issues — credentials are never read, exported, or modified). |
| `approve` | Parked in `awaiting-approval` for a human. Any approve-flag (`touches-code`, `touches-logic`, `adds-node`, `removes-node`, `large-diff`, `touches-credentials`, `touches-trigger`, `touches-webhook`, `sends-external`, `deletes-data`) or `requiresApproval: true` lands here. Approve, reject, and revert from the dashboard or a Telegram card. |
| `auto-promote` | Sandbox-verified safe patch applied automatically (shown as `auto` in detail JSON). Requires all-safe flags (`safe-value-fix`, `safe-expression-fix`, `retry-backoff`, `on-error-continue`), `scope: affected-nodes-only`, `reversible: true`, confidence `>= 0.8`, a passing verification, and patch similarity `>= 0.8`. |
| `escalate` | Strictest outcome and the default on doubt: unknown flags, mixed safe+approve flags, low or missing confidence, or malformed verdicts all escalate. |

Promotion additionally withholds `auto-promote` unless the classifier tier itself is `auto-promote`, verification has not failed, and patch similarity meets the threshold; the iteration gate returns `retry` while verification is pending and terminal `give-up` after 3 unsuccessful attempts.

## Demo scenarios

The mock upstream (`src/mockupstream/app.ts`) drives the demo workflow's HTTP node: `GET /api/users` serves user rows, `GET /chaos` shows the chaos state, `POST /chaos` sets it (`schema: "old" | "new"`, `fail_next` countdown, `fail_status`), and `GET /healthz` is the readiness probe.

- Evaluation test-run replay strategy (issue #100): the replay domain adds a first-class `test-run` strategy (`apps/server/src/replay/test-run-strategy.ts`) behind the existing strategy port, backed by the n8n client's new `createTestRun`/`getTestRun`/`listTestRuns` endpoints. It resolves the patched workflow (from the stored patch or workflow artifact), requires a configured evaluation trigger (`n8n-nodes-base.evaluationTrigger`, case/punctuation tolerant) before calling anything, POSTs the patched workflow to `/api/v1/workflows/{id}/test-runs` with a replay-scoped `Idempotency-Key`, polls bounded until terminal, and maps the result to the standard five-assertion replay report with `runner_type: "test-run"`. Missing evaluation triggers return HTTP `409 {"error":"evaluation_trigger_missing"}` at enqueue (and a 409-class error result if a queued job bypasses preflight); unsupported test-run APIs map to 409-class `test_run_unsupported`, 429s use the n8n client retry policy, and there is no silent fallback to the customer runner. The worker always registers the strategy using the tenant's encrypted instance credentials, placing it before any runner-provided ports.
- Approval, publish, rollback, and post-publish verification (issue #101): `POST /api/patches/:id/approve` (owner-only; alias `/api/approvals/:id/approve`) requires a passed replay record, reuses the stored snapshot on retries, fetches the live workflow, stores a redacted deterministic snapshot artifact under `tenant/<tenant_id>/snapshot-<patchId>`, writes the snapshot columns + pending approval + pre-publish `approve` audit row before any n8n write, then `PUT`s the patched workflow with `publishIfActive=false`, `POST`s `/publish` with the new `versionId`, polls `publication-status` within `KINTSUGI_PUBLISH_POLL_TIMEOUT_MS` (tolerating 404/405 and unreadable status as `unknown`; still `in_progress` after the budget persists `publication_status: "in_progress"` without dropping the accepted publish), writes the `publish` audit, marks patch/failure/approval `published`, and best-effort enqueues a durable `verify-prod` job. n8n 409 conflicts return first-class `409` JSON with a human-readable `message` carrying the n8n message + reason (and no published status); other upstream failures return `502`. `POST /api/patches/:id/rollback` republishes the stored snapshot `versionId` directly; when n8n reports that version missing it fetches the unredacted version body through `getWorkflowVersion`, `PUT`s it with `publishIfActive=false`, publishes the new `versionId`, and reports that version as `restored_version_id`, while an unavailable version or missing `snapshot_version_id` returns `502 snapshot_version_unavailable` without ever writing the redacted snapshot artifact back; on success it marks patch/failure/approval `rolled_back`. `POST /api/patches/:id/send-back` (aliases `/send_back`, `/sendback`, `/request-changes`) marks the reviewed patch terminal `sent_back` and returns an active failure (`patched`/`patching`/`awaiting_approval`) to `diagnosed` so planning can produce a fresh patch; `POST /api/patches/:id/dismiss` updates patch/approval/failure to `dismissed` (blocked for `published`/`verified`/`rolled_back` at both failure and approval layers) with audits; `GET /api/approvals` returns `{ok:true, approvals, queue}`, and `GET /api/patches/:id`/`GET /api/approvals/:id` expose the serialized context. `POST /api/patches/:id/verify` (aliases `/verify-prod`, `/verify-production`, `/verification`, `/verify-poll`, `/api/verify-prod/:id`, and `POST /api/verify-prod` with `{patch_id}`) polls n8n executions for up to 24h from `published_at`, ignores the original failure execution, selects the earliest successful post-publish execution (with unfiltered fallback when filters are rejected), and marks patch/failure `verified` recording `mttr_ms`/`mttr_seconds`, `verified_at`, and `verified_execution_id` with a `verify` audit row; pending polls return `200` without changing status, and the durable `verify-prod` handler re-enqueues a delayed poll (bounded by `published_at + 24h`) for pending and upstream-error outcomes until verified or expired. Pre-publish successful executions are ignored; only timestamped post-publication executions (or untimed fixtures) can verify. `GET /api/patches/:id/verification` reads verification state. `0013_approval_publish_verify.sql` adds the publish/rollback/verification/MTTR columns; modules live in `apps/server/src/approvals/`, `publish/`, `verify-prod/`, `api/approvals.ts`, `api/verify-prod.ts`, and `db/{approval-repository,verify-prod-repository,patch-publish-mappers}.ts`.
- Hash-chained audit log and verify endpoint (issue #102): `audit_events` is append-only and every audit write goes through `appendAuditEvent`, which takes a per-tenant transaction advisory lock and stores `target`, `before_hash`/`after_hash`, `prev_hash` (genesis `0`×64 for the first event), and a SHA-256 `hash` over the canonical sorted-key event JSON plus `prev_hash` with strictly monotonic timestamps. `GET /api/audit` lists the session tenant's events newest-first and `GET /api/audit/verify` recomputes self-hashes and `prev_hash` linkage, returning exactly `{"valid":true}` or `{"valid":false,"first_broken_id":"<id>"}`. `0014_audit_chain.sql` adds the chain columns and the migration runner chains existing approval/audit rows in the same transaction. Modules live in `apps/server/src/security/audit-chain.ts`, `audit/`, `api/audit.ts`, and `db/{audit-repository,audit-backfill}.ts`.
- Weekly reports (issue #111): `GET /api/reports/weekly` and `GET /api/reports/weekly.csv` require a session cookie (`401 {"error":"unauthorized"}` JSON without one) and aggregate only the caller tenant's failures and replays. The JSON response includes `week`, `week_start`, `failures`, `fixed_failures`, `fix_rate`, `fix_rate_percent`, `mttr_minutes`, `mttr_ms`, `replay_accuracy`, `replay_accuracy_percent`, `replay_passed`, `replay_total`, `top_workflows` (top five by failure count with payload display-name fallback), and newest-first UTC ISO-week `weeks` buckets; `GET /api/reports/weekly.csv` returns `Content-Type: text/csv`, `Content-Disposition: attachment; filename="weekly-report.csv"`, and a stable first line `week,failures,fix_rate,mttr_minutes`. The authenticated `/app/reports` (and `/reports`) screen renders the server-computed KPI cards, top recurring workflows table, weekly breakdown table, loading/empty/error states, and a CSV download button disabled while loading. Report rules live in `apps/server/src/reports/`, routes in `apps/server/src/api/reports.ts`, SQL in `apps/server/src/db/report-repository.ts`, and UI in `apps/web/features/reports/`.
- Scenario 1 — schema drift (`e2e/scenario1.test.ts`): upstream switches to the new schema while the Set node still maps old field names. The worker proposes a Set-only patch, sandbox replay goes green, tier `auto` → promoted.
- Scenario 2 — transient 429/502 (`e2e/scenario2.test.ts`): upstream fails the next N calls, then recovers. The worker proposes a retry/backoff patch, verification runs fail-then-pass, tier `auto` → promoted.
- Scenario 3 — human broke the Code node (`e2e/scenario3.test.ts`): a hand edit breaks validation. The worker restores from the baseline snapshot, sandbox verifies, tier `approve` → parked in `awaiting-approval` until a human approves via the token-gated endpoint.

## Configuration

Every application variable is optional: unset (or blank) disables the feature that uses it, never the process. The one exception is `POSTGRES_PASSWORD`, which `docker compose up -d db` requires in `.env` (no hardcoded default). Copy `.env.example` to `.env` (`node --env-file=.env ...`) — blank means unset, with the per-variable fallback noted below.

| Variable | Default when blank | Purpose |
|---|---|---|
| `PORT` | `8080` (via `KINTSUGI_PORT`, then `8080`) | Receiver port. Precedence: `PORT`, then `KINTSUGI_PORT`, then `8080`; blank or invalid values fall through instead of crashing startup. |
| `KINTSUGI_PORT` | `8080` | Second-preference receiver port, same fall-through semantics. |
| `DASHBOARD_TOKEN` | unset (open locally) | Bearer token guarding dashboard mutations (`Authorization: Bearer <token>`); unset disables auth for local use. |
| `LLM_PROVIDER` | unset (LLM repair off) | LLM provider selection: `openrouter` or `deepseek`; unset (or blank/unknown) means LLM-off with zero outbound inference calls. |
| `OPENROUTER_API_KEY` | unset (OpenRouter off) | OpenRouter credentials; unset disables the OpenRouter provider. |
| `OPENROUTER_BASE_URL` | built-in default | Override of the OpenRouter API base URL. |
| `DEEPSEEK_API_KEY` | unset (DeepSeek off) | DeepSeek credentials; unset disables the DeepSeek provider. |
| `DEEPSEEK_BASE_URL` | built-in default | Override of the DeepSeek API base URL. |
| `MODEL_FAST` | unset | Model id for the fast role; used verbatim. |
| `MODEL_REASON` | unset | Model id for the reasoning role; used verbatim. |
| `MODEL_JUDGE` | unset | Model id for the judge role; used verbatim. |
| `KINTSUGI_MOCK_LLM` | unset (mock off) | Test/scratch only: legacy v1 `createLLM` selects the deterministic mock on exact `1`; v2 `createLLMPort` accepts `1`, `true`, `mock`, or a scenario token and beats any live provider. `0`/`false`/`off`/blank keeps mock off. Never a deployment workflow. |
| `MOCK_LLM_SCENARIO` | `valid` | Mock scenario for the v2 LLM diagnosis stage: `valid` (default), `invalid-json`/`invalid_json`/`malformed-json`, or `missing-root-cause`/`missing_root_cause`/`missing-root`. Also read from `KINTSUGI_MOCK_LLM_SCENARIO` and `LLM_MOCK_SCENARIO`. |
| `MOCK_LLM_RESPONSE` | unset | Raw completion text override for the deterministic mock; when non-blank it wins over the scenario fixture. Also read from `KINTSUGI_MOCK_LLM_RESPONSE` and `LLM_MOCK_RESPONSE`. |
| `TELEGRAM_BOT_TOKEN` | unset (notifier off) | Telegram bot credentials; either one unset keeps the notifier off. |
| `TELEGRAM_CHAT_ID` | unset (notifier off) | Telegram chat target; either one unset keeps the notifier off. |
| `TELEGRAM_NOTIFIER_ENABLED` | off | Opt-in Tier-2 approval cards. Only the exact value `true` (trimmed, case-insensitive) enables sends; anything else keeps the notifier off with zero outbound calls. |
| `TELEGRAM_API_BASE_URL` | built-in `https://api.telegram.org` | Override for tests pointing at a stub server. |
| `KINTSUGI_DB_PATH` | `kintsugi.db` in the working directory | SQLite file for repair events, snapshots, decisions, LLM traces, and metrics. Use `:memory:` only for scratch/testing. |
| `KINTSUGI_WEB_ROOT` | `dist/public`, then `apps/web/out` | Static web-export root the receiver hosts at `/`; blank falls through to the built-output defaults, nonexistent directories are ignored. |
| `N8N_BASE_URL` | unset (n8n flows off) | n8n instance root URL (the client appends `/api/v1`); both this and `N8N_API_KEY` blank keeps every n8n-backed flow off. |
| `N8N_API_KEY` | unset (n8n flows off) | n8n API key sent as `X-N8N-API-KEY` on every client request. |
| `TINYFISH_API_KEY` | unset (search off) | TinyFish search credentials; unset (or blank) keeps diagnose enrichment offline with zero outbound search calls. |
| `TINYFISH_API_BASE_URL` | built-in default | Override of the TinyFish search base URL (`https://agent.tinyfish.ai`); blank means the built-in default. |
| `MOCK_UPSTREAM_URL` | seeder default `http://localhost:3001` | Mock-upstream root driving the demo workflow HTTP node (`<base>/api/users`). |
| `KINTSUGI_PUBLIC_URL` | `http://localhost:<port>` | Public Kintsugi root used to build the error-trigger `/error-hook` target. |
| `DATABASE_URL` | built from `POSTGRES_*` | Postgres connection string for `npm run migrate`; blank builds the local URL from `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT`, and `POSTGRES_DB` (omitting the password segment when `POSTGRES_PASSWORD` is blank). |
| `POSTGRES_DB` | `kintsugi` | Local Postgres database name used by compose and the blank-`DATABASE_URL` fallback. |
| `POSTGRES_USER` | `kintsugi` | Local Postgres user used by compose and the blank-`DATABASE_URL` fallback. |
| `POSTGRES_PASSWORD` | unset (`docker compose up -d db` requires it) | Local Postgres password; no hardcoded default, compose fails fast when missing, and the blank-`DATABASE_URL` fallback includes it only when non-blank. |
| `POSTGRES_PORT` | `5432` | Loopback port compose publishes Postgres on and the blank-`DATABASE_URL` fallback uses. |
| `KINTSUGI_VERIFY_PROD_POLL_INTERVAL_SECONDS` | `30` | Delay between durable `verify-prod` polling jobs while a published patch awaits its first successful execution, capped at the remaining 24h verification window; blank or invalid values fall back to `30`. |
| `KINTSUGI_PUBLISH_POLL_INTERVAL_MS` | `500` | Delay between n8n `publication-status` reads after approve/rollback `POST /publish`; blank or invalid values fall back to `500`. |
| `KINTSUGI_PUBLISH_POLL_TIMEOUT_MS` | `15000` | Total publication-status polling budget in milliseconds for approve/rollback; an exhausted budget persists `published`/`rolled_back` with `publication_status` `in_progress`, and status-read failures degrade to `unknown`; blank or invalid values fall back to `15000`. |
| `QUEUE_RETRY_LIMIT` | `2` | Durable queue retries after the first failed attempt; blank or invalid values fall back to `2`. |
| `QUEUE_RETRY_DELAY_SECONDS` | `1` | Base delay between retries in seconds; blank or invalid values fall back to `1`. |
| `QUEUE_RETRY_BACKOFF` | `true` | Enables exponential retry backoff (`true`/`false`); blank or invalid values fall back to `true`. |
| `KINTSUGI_HOOK_MAX_BYTES` | `1048576` (1 MiB) | Maximum `POST /hooks/:token` request body in bytes; blank or invalid values fall back to the default, larger bodies return `413`. |
| `KINTSUGI_HOOK_RATE_LIMIT` | `60` | Maximum authenticated hook requests per instance per fixed window; blank or invalid values fall back to `60`, excess returns `429`. |
| `KINTSUGI_HOOK_RATE_WINDOW_MS` | `60000` | Hook rate-limit window in milliseconds; blank or invalid values fall back to `60000`. |
| `KINTSUGI_ARTIFACTS_DIR` | `<cwd>/data/artifacts` | Local volume root for tenant-prefixed artifacts written under `tenant/<tenant_id>/<artifact_id>`; relative paths resolve against the working directory. |
| `KINTSUGI_ARTIFACT_RETENTION_DAYS` | `30` | Artifact retention window in days for `npm run retention`; blank or invalid values fall back to `30`, `0` is valid. |
| `KINTSUGI_ENCRYPTION_KEY` | process-ephemeral random key | AES-256-GCM key-encryption key for stored instance API keys: 64-char hex, base64/base64url 32-byte key, or passphrase hashed to 32 bytes; blank keeps startup working with a process-local key. |
| `KINTSUGI_ENCRYPTION_KEY_ID` | deterministic key fingerprint | Key id recorded with encrypted API keys and envelopes. |
| `KINTSUGI_RUNNER_TOKEN_SECRET` | unset (runner dispatch off without URL) | Shared HMAC secret used by the server to sign short-lived replay job tokens and by the runner to verify them; the runner also reads `RUNNER_TOKEN_SECRET` when this key is blank. |
| `KINTSUGI_RUNNER_TOKEN_TTL_SECONDS` | `300` | Runner job token lifetime in seconds; `0`/negative values produce immediately expired tokens. |
| `KINTSUGI_RUNNER_URL` | unset (worker uses existing replay behavior) | Base URL of the customer-side runner (`POST /jobs`). Set to enable the runner-backed replay strategies in the worker. |
| `KINTSUGI_RUNNER_REQUEST_TIMEOUT_MS` | `60000` | Server-side runner HTTP request timeout in milliseconds. |
| `KINTSUGI_RUNNER_PORT` | `8099` (falls back to `PORT` first) | Customer-side replay runner port; precedence is `KINTSUGI_RUNNER_PORT`, then `PORT`, then `8099`; blank falls through to `PORT`, while invalid values fall back to `8099`. |
| `KINTSUGI_RUNNER_HOST` | unset | Runner bind host; blank leaves it unset in the parsed config. |
| `KINTSUGI_RUNNER_BACKEND` | `auto` | Runner execution backend: `auto`, `docker`, or `local`; blank or unknown falls back to `auto`. Also read from `KINTSUGI_RUNNER_MODE`. |
| `KINTSUGI_DOCKER_BIN` | `docker` | Docker CLI binary used by the sandbox backend; also read from `KINTSUGI_RUNNER_DOCKER_BIN`. |
| `KINTSUGI_N8N_IMAGE` | `n8nio/n8n:latest` | n8n container image used for sandbox execution; also read from `KINTSUGI_RUNNER_N8N_IMAGE`. |
| `KINTSUGI_RUNNER_CPU_LIMIT` | `1` | Maximum container CPU cap; blank or invalid values fall back to `1`, and job-requested caps may only lower it. |
| `KINTSUGI_RUNNER_MEMORY_MB` | `512` | Maximum container memory cap in MiB (minimum `16`); blank or invalid values fall back to `512`, and job-requested caps may only lower it. |
| `KINTSUGI_RUNNER_TIMEOUT_MS` | `30000` | Maximum job execution timeout in milliseconds; blank or invalid values fall back to `30000`, and job-requested timeouts may only lower it. |
| `KINTSUGI_RUNNER_PIDS_LIMIT` | `128` | Maximum container PID cap; blank or invalid values fall back to `128`, and job-requested caps may only lower it. |
| `KINTSUGI_RUNNER_MAX_BODY_BYTES` | `1048576` (1 MiB) | Maximum signed job request body in bytes; blank or invalid values fall back to `1048576`, larger bodies return `413`. Also read from `KINTSUGI_RUNNER_MAX_BYTES` and `KINTSUGI_RUNNER_MAX_PAYLOAD_BYTES`. |
| `KINTSUGI_RUNNER_PROXY_PORT` | `18080` | Loopback port for the cassette mock proxy inside the ephemeral n8n sandbox container; blank or invalid values fall back to `18080`. |

## Security

- Sanitizer boundary before any LLM prompt (`src/security/sanitize.ts`): strips invisible and Bidi-override characters, normalizes homoglyph confusables, flags instruction-shaped lines. A hostile upstream API must not steer the diagnoser.
- Credential redaction (`src/security/redact.ts`): secret-shaped strings (JWTs, provider keys, `Bearer` values, `password=`/`token=`/`apiKey=` assignments) become `[REDACTED]`; every `credentials` key is dropped from workflow views sent to the LLM, snapshots, or the dashboard. Credentials are never read, exported, or modified.
- Secrets live in `.env` only (`OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `N8N_API_KEY`, `TELEGRAM_BOT_TOKEN`, `POSTGRES_PASSWORD`); never logged, never committed. `.gitignore` and `.dockerignore` both exclude `.env`, databases, and runtime data.
- Sandbox safety: HTTP-node hosts are checked against an egress allowlist (warn-only finding on the result); the sandbox workflow copy is deleted after verification unless explicitly kept.
- Dashboard/API auth: the web shell at `GET /`, the legacy dashboard at `GET /dashboard`, and the feed/detail fragment endpoints are publicly viewable; approve, reject, and revert require `DASHBOARD_TOKEN` when set.
- Content-Security-Policy: every HTTP surface (receiver, v2 API, mock upstream, and the standalone static-export server) sends a strict same-origin CSP with `default-src 'self'`; inline scripts/styles in HTML are allowlisted only by exact SHA-256 hashes, and the legacy `/dashboard` htmx page alone permits `https://unpkg.com` in `script-src`. No production policy allows `'unsafe-inline'`, `'unsafe-eval'`, or wildcard origins (Next.js dev mode uses a development-only policy for its own runtime).
- Patches are applied by code and validated: only affected nodes, only resolvable paths, exact-diff check — unrelated-node edits are rejected.

## Search

Opt-in web-search enrichment for hard diagnoses (evidence only — it never changes tiering or gates).

- When the first diagnose verdict comes back weak — unknown (or blank) `failure_class`, or `confidence < 0.6` — and `TINYFISH_API_KEY` is set, the diagnose stage runs one TinyFish search, sanitizes the top-5 hits (title/url/snippet) through the same sanitizer boundary as every other untrusted input, and re-prompts the LLM with the evidence inside the existing `<data>` boundary.
- Offline by default: with `TINYFISH_API_KEY` unset (or blank) the search port is a no-op fake — zero outbound calls to `agent.tinyfish.ai`, and the first verdict stands as-is.
- Every search call is audited: one `llm_traces` row with stage exactly `search` (model `tinyfish`) records the capped query, the capped evidence, and the returned hits for the event. The enriched second verdict keeps stage `diagnose`.
- Search failures degrade to the first verdict; `TINYFISH_API_BASE_URL` overrides the base (`https://agent.tinyfish.ai` by default).

## Docker

One image (`kintsugi:latest`), multiple commands:

- `docker build -t kintsugi:latest .` — builds from `node:22.23.4` (builder) to `node:22.23.4-slim` (runner).
- `docker run kintsugi:latest kintsugi api` — receiver serving the v2 web shell at `/`, legacy dashboard at `/dashboard`, plus the webhook API (the default command).
- `docker run kintsugi:latest kintsugi worker` — repair-loop poller.
- `docker run kintsugi:latest mock-upstream` — chaos mock upstream.
- `docker build -t kintsugi-runner:latest runner/` — builds the standalone customer-side runner image from the `runner/` Docker build context (Node 22.23.4, Docker CLI, non-root; equivalent to `docker build -f runner/Dockerfile -t kintsugi-runner:latest runner/`); `runner/.dockerignore` applies to this context. Run it on the customer host with `KINTSUGI_RUNNER_TOKEN_SECRET` and your own container-runtime policy. No host runtime socket is mounted by any Kintsugi-hosted image or compose service.

Compose profiles (`docker-compose.yml`):

- `docker compose --profile dev up --build` — all-in-one demo: `api`, `worker`, `mock-upstream`, plus real n8n (dev-profile only, never deploy).
- `docker compose --profile deploy up --build` — no n8n; `api` + `worker` join the existing external `web_gateway` network (create it first with `docker network create web_gateway` if missing).

All kintsugi services read the same `.env` file when present; a missing file is fine for the app services (every variable other than `POSTGRES_PASSWORD` falls back to its default), but the `db` service requires `POSTGRES_PASSWORD` in `.env` and fails fast when it is missing. Ports publish on loopback only (`127.0.0.1:${PORT:-8080}:8080`, `127.0.0.1:${MOCK_UPSTREAM_PORT:-3001}:3001`); `api` and `mock-upstream` carry container healthchecks against their `/healthz` endpoints.

> [!NOTE]
> `MOCK_UPSTREAM_PORT`, `N8N_PORT`, and `N8N_VERSION` appear only in `docker-compose.yml` as host-side overrides for published ports and the n8n image tag — the app itself never reads them (only `loadSettings` vars from the Configuration table reach the code).

## CLI

One binary, four subcommands (`src/cli.ts`, `bin/kintsugi`):

- `kintsugi api` — serve the v2 web shell at `/`, the legacy dashboard at `/dashboard`, and the webhook API (mirrors `node dist/src/receiver/app.js` and `npm start`).
- `kintsugi worker` — run the repair-loop poller until `SIGINT`/`SIGTERM`.
- `kintsugi fix <event-id>` — inline single-event repair: runs the full repair turn for one stored event and prints a verdict report; exit `0` when the turn completes, `1` on error.
- `kintsugi seed-demo` — install the demo workflows into the configured n8n; prints exactly two lines to stdout (`demo <id>`, `error-trigger <id>`) and exits `0`. Missing n8n configuration exits `2` with a message on stderr.

## Troubleshooting

- Wrong port? Binding precedence is `PORT`, then `KINTSUGI_PORT`, then `8080` — blank or invalid values fall through to the next source instead of crashing, so check for typos (`PORT=abc` silently falls through).
- Empty feed? Events only appear after `POST /error-hook` fires — `curl` a failing execution payload at it, or run `seed-demo` plus the mock upstream. Unknown routes and ids return JSON `404`, never 5xx, so a `404` means "nothing stored yet", not a crash.
- Database confusion? The default store is the `kintsugi.db` file in the working directory; set `KINTSUGI_DB_PATH` to share one file between the API and worker (compose mounts `/data/kintsugi.db`). Use `:memory:` only for scratch runs and tests — nothing persists.
- Telegram silent? It is off by default: it needs `TELEGRAM_BOT_TOKEN` **and** `TELEGRAM_CHAT_ID` **and** `TELEGRAM_NOTIFIER_ENABLED=true` (exact value, case-insensitive). Anything else means zero outbound calls — check the spelling of `true`.
- n8n calls failing? Both `N8N_BASE_URL` and `N8N_API_KEY` must be set; either one blank keeps every n8n-backed flow (seeder, `fix`, worker promotion) off. The client appends `/api/v1`, so the base URL must be the instance root.
- Mutations return `401`? Set `Authorization: Bearer <token>` matching `DASHBOARD_TOKEN`; when the token var is unset, auth is open for local use.

## Limitations

- Local-first store: the state of record is a single SQLite file (`KINTSUGI_DB_PATH`). No multi-replica or Postgres backend exists; concurrent writers share one file.
- LLM off by default: with no provider key set, the repair pipeline diagnoses and gates without inference — events are stored and classified, but no patch is proposed. Set `LLM_PROVIDER` plus its key (or `KINTSUGI_MOCK_LLM=1` for scratch) to get patches.
- Sandbox replays the captured failure payload against a workflow copy; external side effects of the original run are not undone, and HTTP egress is allowlist-checked (warn-only), not blocked.
- The dashboard has no user accounts or roles — one shared `DASHBOARD_TOKEN`, open when unset. Do not expose it to the public internet without a reverse proxy in front.
- `seed-demo` targets a real n8n instance; browser coverage lives in the Playwright vertical-slice suite (`npm run e2e`), which uses loopback fake n8n/runner fixtures and writes desktop + 390px screenshots under `e2e/artifacts/screenshots/`.

## License

MIT — see [LICENSE](LICENSE).
