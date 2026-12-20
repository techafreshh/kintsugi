# AGENTS.md — operating rules for this repository

Kintsugi: a self-repairing agent for n8n. The repo hosts the legacy v1 repair
engine (`src/`, single package) alongside the v2 workspace baseline (Postgres,
API, Next.js app). Read this before editing.

## Folder responsibilities

| Path | Responsibility |
|---|---|
| `packages/shared/` | Framework-free shared contracts (`@kintsugi/shared`), e.g. the `/healthz` shape. No Node I/O, no dependencies. |
| `packages/core/` | Pure domain modules moved out of legacy `src/` (`sanitize`, `redact`, `workflowDiff`, `workflowView`, `connections`, `patchOps`, `tier`; `@kintsugi/core`). No Node I/O, no framework imports. |
| `apps/server/src/main.ts` | Thin v2 API entrypoint: compose config + `createApp()` + serve. No route definitions. |
| `apps/server/src/app.ts` | Composes route registration and JSON 404/500 fallbacks. |
| `apps/server/src/api/` | HTTP route handlers and middleware (one file per domain; `/healthz` lives in `health.ts`, `/api/auth/*` routes in `auth.ts` composing login/logout throttling, session guard in `auth-middleware.ts` with reusable `createSessionGuard`, authenticated artifact streaming in `artifacts.ts`, instance CRUD/rotation in `instances.ts`, failure list/detail/dismiss/guarded-transition/diagnose routes in `failures.ts`, patch planning aliases in `patches.ts`, replay queue/read routes in `replays.ts` with shared replay serialization in `replay-view.ts`, approval/rollback/send-back/dismiss/queue routes in `approvals.ts` with shared context serialization in `approval-view.ts`, post-publish verification trigger/state routes in `verify-prod.ts`, and public bounded `POST /hooks/:token` intake in `hooks.ts`; route handlers parse/shape HTTP only). |
| `apps/server/src/approvals/` | Framework-, SQL-, and HTTP-free approval domain (issue #101): `types.ts` shared patch/approval context, artifact/repository/client-resolver/verify-enqueuer ports and outcomes, `snapshot.ts` builds redacted deterministic `snapshot-<patchId>` documents and extracts snapshot workflow/version for rollback, `service.ts` composes approve (snapshot + pre-publish audit before any n8n write), publish conflict mapping, rollback, send-back, dismiss, queue, and detail reads (owner role enforced at the HTTP layer in `api/approvals.ts`), and `index.ts` is the public barrel. |
| `apps/server/src/publish/` | Framework-, SQL-, and HTTP-free publish domain (issue #101): `types.ts` narrow `PublishClient` port and approve/rollback outcomes, `errors.ts` classifies n8n/fake HTTP errors and builds conflict messages carrying n8n message + reason, `workflow.ts` extracts patched workflows/versions and shapes writable update payloads, `sequence.ts` runs PUT (`publishIfActive=false`) -> POST publish with new `versionId` -> publication-status checks and snapshot-version rollback republish with fallback, and `index.ts` is the public barrel. |
| `apps/server/src/verify-prod/` | Framework-, SQL-, and HTTP-free post-publish verification domain (issue #101): `types.ts` verification context/client/repository/job/outcome contracts, `select.ts` tolerant execution-list normalization, successful execution selection, MTTR, and 24h window rules, `service.ts` polls executions with unfiltered fallback and records verified/MTTR or pending/expired, `handler.ts` parses durable job data, delegates to the service, and re-enqueues delayed pending polls bounded by the 24h window, `enqueue.ts` adapts jobs to the durable `verify-prod` queue (attempt-scoped idempotency keys and delayed `startAfter`), and `index.ts` is the public barrel. |
| `apps/server/src/failures/` | Framework-, SQL-, and HTTP-free failure domain (issue #93): `types.ts` shared status/stage/record/repository contracts, `state-machine.ts` canonical statuses, alias normalization, edge ownership, and conflict evaluation, `fingerprint.ts` deterministic SHA-256 from workflow id, last node, and normalized error class, `service.ts` list filter normalization, detail enrichment, idempotent dismiss, and guarded transitions over an injected `FailureRepository`, and `index.ts` public barrel. |
| `apps/server/src/capture/` | Framework- and SQL-free error-hook capture domain (issue #90): `config.ts` parses hook payload-cap/rate-limit env settings, `webhook.ts` owns hook auth, size/rate limits, Error Trigger json extraction, idempotent claim orchestration, raw artifact persistence, enqueue handoff, and compensation, `enqueue.ts` adapts capture jobs to the durable `capture` queue, and `index.ts` is the public barrel. |
| `apps/server/src/replay/` | Framework-, SQL-, and HTTP-free replay domain (issues #97/#98): `strategy.ts` defines `runner`/`test-run`/post-approval `retry` names, normalization, approval gating, and injected strategy port; `assertions.ts` owns the five standard assertions, normalization, pending defaults, and evaluation; `report.ts` owns outcome precedence, report shaping, and redacted log serialization; `types.ts` shared records/ports/outcomes; `persist.ts` composes report persistence and logs artifact storage; `service.ts` orchestrates enqueue validation, strategy execution, report reads, and job parsing; `enqueue.ts` adapts replay jobs to the durable `replay` queue; `cassettes.ts` owns request keying, the cassette index, and public cassette helpers; `cassette-core.ts` owns body hashing, entry normalization, and exchange-record extraction; `cassette-extract.ts` owns tolerant wrapper/runData collection; `mock-proxy.ts` owns the pure cassette-backed mock HTTP handler, call logging, 599 unmatched violations, and report metrics; `index.ts` is the public barrel. No runner container executes here; `runner-client.ts`/`runner-token.ts`/`runner-errors.ts`/`runner-job-normalize.ts` own short-TTL HS256 signed job tokens (embedded claims + detached canonical digest), redaction, env config, and HTTP dispatch; `runner-strategy.ts` adapts the runner report into the strategy/report pipeline; `test-run-workflow.ts` resolves the patched workflow/workflow id/instance id and detects a configured evaluation trigger; `test-run-normalize.ts` owns test-run payload unwrapping, pending/terminal detection, and outcome derivation; `test-run-report.ts` maps terminal n8n test-run responses to standard assertions/outcome/logs and builds 409-class error results; `test-run-strategy.ts` implements the `test-run` port (trigger preflight, injected n8n client resolution, patched-workflow POST, bounded polling, client-error classification) with no direct HTTP. |
| `apps/server/src/pipeline/` | Framework-, SQL-, and filesystem-free capture/diagnosis pipeline domain: `capture.ts` consumes capture jobs, loads the tenant failure, resolves the instance n8n client, fetches execution/workflow data, redacts everything, stores deterministic derived artifacts, and completes the `new` → `diagnosing` transition; `timeline.ts` is pure tolerant n8n runData/workflow → node timeline extraction; `evidence.ts` builds exact `{kind,node,path,quote}` diagnosis evidence pointers over tolerant fixture traversal (`evidence-collect.ts`/`evidence-signals.ts`); `diagnose-rules.ts` defines deterministic HTTP/auth/rate/schema, expression/property, missing-data, and node-type rules; `diagnose.ts` loads failure/artifacts and records rule diagnoses through a generic advisor seam without LLM imports; `diagnose-llm.ts` is the dedicated issue #95 LLM diagnosis stage (prompt build via `llm/`, raw completion, schema validation, evidence resolution, trace write, accepted/rejected/unavailable) and composes `createLlmDiagnosisService`; `patch-generate.ts` deterministically derives minimal allowlisted ops from diagnosis/workflow/execution, `patch-rules.ts` owns allowlist schema, refusal classes, affected-node derivation, and diagnosis synthesis, `patch-validate.ts` owns exact-diff/scope validation and risk labels, `patch-evaluate.ts` composes pure planning, `patch-service.ts` composes planning over persistence/artifact ports, and `patch-plan.ts` is the public patch barrel; `index.ts` is the pipeline public barrel. No route, framework, or SQL imports; only `diagnose-llm.ts` imports `llm/`. |
| `apps/server/src/artifacts/` | Tenant-prefixed local artifact storage adapter (`store.ts`), pure key builder (`keys.ts`), env config (`config.ts`), bounded-retention job handler/CLI (`retention.ts`, `retention-cli.ts`), and public barrel (`index.ts`). No route or framework imports. |
| `apps/server/src/instances/` | Framework-free instance domain: `health.ts` performs the minimal authenticated `GET /api/v1/workflows?limit=1` probe (`deployment_type`, `scopes`, reachability), `service.ts` owns onboarding/list/get, rotation, disconnect, and hook authentication over an injected `InstanceRepository`, and `index.ts` is the public barrel. |
| `apps/server/src/llm/` | Framework- and SQL-free LLM diagnosis layer (issue #95): `port.ts` defines `LLMPort` (`complete(prompt)` raw completion) plus `OffLLM` and env-based `createLLMPort`, `mock.ts` deterministic schema fixture + invalid-output scenarios selected by `KINTSUGI_MOCK_LLM`, `providers.ts` lazy pi-ai OpenRouter/DeepSeek adapters, `schema.ts` strict zod verdict schema/parser, `prompts.ts` hardened single `<data>` prompt boundary with redaction/secret scrubbing, `trace.ts` trace contracts/caps, and `index.ts` the public barrel. No route, framework, or SQL imports. |
| `apps/server/src/n8n/` | Typed n8n v2 client (issue #91): `client.ts` owns endpoint methods, 429 retry orchestration, idempotency headers, and private in-memory API-key handling, `transport.ts` owns URL/header/JSON wire helpers, `schemas.ts` owns zod response/request contracts, `retry.ts` the bounded backoff/Retry-After policy, `errors.ts` sanitized typed errors, `credentials.ts` decrypts stored instance keys for client construction, and `index.ts` is the public barrel. The client also owns evaluation test-run endpoints (`createTestRun` POST `/api/v1/workflows/{id}/test-runs` with patched-workflow body + idempotency key, `getTestRun`, `listTestRuns`) with loose zod schemas, reusing the same 429 retry/redaction path. No route or UI imports. |
| `apps/server/src/security/` | `crypto.ts` owns AES-256-GCM envelope encryption for stored API keys (fresh DEK, wrapped under `KINTSUGI_ENCRYPTION_KEY`, key id, AAD `<tenant_id>:<instance_id>`) plus webhook token/secret generation and SHA-256 hashing/constant-time verification; `redact.ts` and `sanitize.ts` are the server adapters over pure `@kintsugi/core` rules, providing recursive `credentials` dropping, secret-field replacement, string redaction, and sanitization for artifacts/timelines. |
| `apps/server/src/auth/` | Framework- and `pg`-free auth domain: `password.ts` (scrypt hash/verify), `session.ts` (opaque token/SHA-256 hash/cookie helpers), `roles.ts` (`owner`/`member` guard), `rate-limit.ts` (in-memory login and logout throttling per IP, plus per-account login failures), and `service.ts` (login, session verification, logout use cases over injected `AuthRepository`). |
| `apps/server/src/db/` | Postgres pool, migration runner, migrate CLI wiring, and tenant data access: `tenant-context.ts` (`withTenant` transaction-local `app.tenant_id` context under the least-privilege `kintsugi_app` role), `tenant.ts` (`tenantScope` shared RLS seam plus unscoped tenant registry lookups), `auth-repository.ts` (auth user/session SQL), `instance-repository.ts` (instance CRUD/rotation/disconnect plus active hook-token lookup SQL under `tenantScope`), `capture-repository.ts` (idempotent `(instance_id, execution_id)` failure claim with initial `new` status, tenant-scoped failure detail read, locked capture completion with one `audit_events` `status_transition`, plus compensation delete under `tenantScope`), `diagnosis-repository.ts` (tenant-scoped diagnosis context read plus locked diagnosis insert with model verdict columns and conclusive `diagnosing` → `diagnosed` transition with one `audit_events` `status_transition`), `diagnosis-mappers.ts` (diagnosis row parsing for the detail reader), `llm-trace-repository.ts` (tenant-scoped `llm_traces` insert/list plus shared detail trace loader), `repositories/failures.ts` (tenant-scoped failure list filters with latest diagnosis class, detail bundle for diagnosis/patches/replays/audit summary/traces including `rule_hits`/`root_cause`/`evidence`, patch `risk_level`/failure `patch_refusal_reason`, and locked status transition with one `audit_events` `status_transition`), `patch-plan-repository.ts` (tenant-scoped patch context read, locked patch insert with `diagnosed → patching → patched` audits, and refusal persistence), `replay-mappers.ts`/`replay-repository.ts` (shared replay row mapping with legacy result fallbacks, tenant-scoped patch/approval context read, guarded queued replay insert and completed-result update, report reads, and enqueue compensation delete), `patch-publish-mappers.ts` (shared patch/approval/verify context projection and row mapping), `approval-repository.ts` (tenant-scoped snapshot-before-publish writes with approvals upsert and pre-publish audit, publish conflict/failure audits, published/rolled-back/sent-back/dismissed updates, and queue/detail reads), `verify-prod-repository.ts` (tenant-scoped verification context read by patch or approval id plus locked published -> verified update with MTTR, verified execution id, and audit), and `tenant-repository.ts` (`createTenant`, `createTenantRepository`). No SQL in route handlers. |
| `apps/server/src/queue/` | Durable pg-boss queue wiring: `contracts.ts` (queue names, `failure_id:stage:attempt` key rules, retry env settings, `skeleton`/`capture`/`replay`/`verify-prod`/`dead-letter` definitions), `store.ts` (idempotency ledger, dead-letter records, side-effect SQL), and `job-queue.ts` (pg-boss lifecycle + atomic ledger+job enqueue). No route or worker-handler imports. |
| `apps/server/src/worker/` | Foreground durable worker: `main.ts` only composes config + queue + consumers and owns signal shutdown; job handlers live in separate modules under `handlers/` (`skeleton.ts`, `capture.ts`, `replay.ts`, `verify-prod.ts`, `dead-letter.ts`, registry `index.ts`). |
| `apps/server/migrations/` | Ordered `.sql` migrations (`0001_…`, `0002_tenant_schema.sql` with tenants + 11 tenant-scoped tables under enabled/forced RLS and `current_setting('app.tenant_id', true)::uuid` policies, `0003_auth.sql` adding `users.password_hash`, role constraint, email lookup, and unique session token hash, `0004_queue.sql` adding unscoped queue idempotency, dead-letter, and side-effect tables, `0005_instances.sql` adding encrypted API key/key id, webhook token/secret hashes, deployment type, scopes, health status, and disconnect columns plus the active webhook token hash index, `0006_capture.sql` adding `failures.execution_id`/`artifact_key` and the partial unique `(instance_id, execution_id)` index, `0007_pipeline_capture.sql` adding `failures.payload_object_key`, `timeline`, `timeline_object_key`, `execution_object_key`, `workflow_object_key`, and `capture_completed_at`, `0008_failures_api.sql` widening `failures.workflow_id` to text, dropping its workflows FK, and adding failure filter/detail indexes, and `0009_diagnosis_rules.sql` adding `diagnoses.rule_hits`, `root_cause`, and `evidence`, `0010_llm_diagnosis.sql` adding diagnosis model/mode/affected_nodes/recommended_fix/complex plus tenant-scoped `llm_traces` under forced RLS, and `0011_patch_planning.sql` adding nullable `patches.risk_level` and `failures.patch_refusal_reason`, `0012_replay_reports.sql` adding replay `runner_type`, `assertions`, `outcome`, `mocked_calls`, `violations`, `logs_object_key`, `duration_ms`, `started_at`, `completed_at`, and the `(patch_id, created_at)` index, and `0013_approval_publish_verify.sql` adding snapshot/publish/rollback/verification/MTTR columns on `patches`, `failures`, and `approvals` plus status indexes), applied by `npm run migrate` and recorded in `schema_migrations`. |
| `apps/web/app/` | Thin Next.js App Router routes + root layout; layout composes `components/app-shell.tsx`; `healthz/route.ts` is the non-UI readiness mirror (`{"ok":true}`). |
| `apps/web/features/<feature>/` | Feature UI and feature-local logic (shell nav, overview, placeholders). |
| `apps/web/components/` | Shared shell chrome (`app-shell.tsx`) and vendored approved-library primitives (`components/ui/`). |
| `apps/web/lib/` | Framework-neutral helpers (`cn()`). |
| `apps/web/next.config.mjs`, `apps/web/scripts/serve-export.mjs` | Static export config (`output: "export"`, trailing slashes) and the dependency-free export server behind `npm run start:web`. |
| `src/receiver/web-shell.ts` | Locates the built web export (`KINTSUGI_WEB_ROOT` → `dist/public` → `apps/web/out`) and mounts it at `/` after the API routes; the legacy htmx dashboard stays at `/dashboard`. |
| `runner/` | Standalone customer-side replay runner (issues #99/#235): `main.ts` thin serve/run dispatch; `shutdown.ts` single-flight SIGINT/SIGTERM drain then exit; `cli.ts` one-shot signed-token execution; `server.ts` bounded `GET /healthz` + `POST /jobs`/`/run`/`/replay` with 401/400/413 handling and active-request draining on close; `token.ts` standalone HS256 verifier; `runner.ts` backend selection, job limits, and report orchestration; `job.ts` tolerant job normalization; `config.ts` env/cap resolution; `workflow-transform.ts` credential stripping, authentication-parameter neutralization, captured-payload trigger injection, and loopback proxy URL rewrite; `mock-proxy.ts` + `assets/mock-proxy.cjs` cassette proxy with single-lookup keying, 599 violations, and loopback server; `docker-backend.ts` ephemeral isolated n8n lifecycle with guaranteed cleanup accounting; `execution-output.ts` tolerant n8n runData/proxy output parsing; `local-backend.ts`/`local-nodes.ts` deterministic loopback fallback; `expression-lexer.ts`/`expression-parse.ts`/`expression-runtime.ts`/`expression-methods.ts`/`expression-builtins.ts`/`expression-eval.ts` AST interpreter for the safe expression/Code subset (no host eval/vm/process access); `assertions.ts` assertion evaluation and node-result normalization; `report.ts` report shaping; `command-runner.ts` injectable spawn seam; `Dockerfile` ships Node 22.23.4 + Docker CLI, no host-runtime socket mount. No server imports. |
| `src/` | Legacy v1 repair engine, CLI, receiver, dashboard, store, notifier, sandbox. Pure modules re-export `packages/core/src/*` via one-line compatibility shims. |
| `test/`, `e2e/` | Vitest suites (unit + static contract + e2e scenarios). Static contract tests read repo text so they run without external services. |
| `docs/`, `DESIGN.md` | `docs/UI_LIBRARY.md` records the UI library ledger; `DESIGN.md` is the visual source of truth. |
| `.agents/PRDs/` | Product briefs (read-only reference). |

## Dependency direction

- UI (`apps/web/app` → `apps/web/features` → `apps/web/components` & `lib`) →
  transport → domain. Domain code never imports React/Next or HTTP framework
  code.
- `apps/server` → `@kintsugi/shared`; `apps/server/src/api` → `app.ts` wiring
  only; `auth/` owns password/session policy and stays framework/`pg`-free;
  `db/` owns `pg` and SQL.
- `@kintsugi/core` and `@kintsugi/shared` stay pure: no Node builtins, no
  framework imports, no I/O.
- Legacy `src/` may import from `packages/core` (today via relative shims);
  core never imports legacy `src/`.
- No circular imports; no new abstraction with a single caller unless it is a
  real seam.

## Commands

```bash
npm ci                  # clean install (root workspaces)
npm run build           # builds shared → core → server → web → runner → legacy tsc
npm test                # vitest run (unit + static contracts + e2e)
npx tsc --noEmit        # typecheck whole repo
npm run migrate         # apply pending Postgres migrations (idempotent)
npm run retention       # delete tenant artifacts older than KINTSUGI_ARTIFACT_RETENTION_DAYS and print JSON counts
npm start               # receiver on PORT (default 8080): v2 web shell at /, v1 API, legacy dashboard at /dashboard
npm run start:api       # v2 API on PORT (default 8080); GET /healthz -> {"ok":true}
npm run worker          # v2 durable pg-boss worker on DATABASE_URL (uses built dist)
npm run dev:web         # Next.js dev server (PORT, default 3000) at /    (alias: npm run dev)
docker compose up -d db # Postgres 16 on 127.0.0.1:5432
```

Legacy runtime entrypoints stay supported: `node dist/src/receiver/app.js` and
`./bin/kintsugi <api|worker|fix|seed-demo>`.

## File budget & structure

- Source files: soft limit 400 lines, hard cap 800 lines. A new source file
  must not exceed 800 lines. Test files: hard cap 1500 lines.
- Files already over the hard cap may shrink or stay flat but must never grow:
  `src/orchestrator/orchestrator.ts` (946 lines) is the known ratchet file — do
  not add to it; extract a seam first if the issue needs behavior there.
- A file is a module boundary, not a bucket: entrypoints compose, domain
  modules own behavior. Split by responsibility, not by line count.
- `components/ui/*` vendored library source is exempt from "rewrite" pressure
  but still kept under the 800-line cap; only edit it to fix imports or wire
  tokens.

## Working conventions

- TypeScript strict, ESM (`nodenext`), `.js` extensions in relative imports.
- All tests run under Vitest (`vitest.config.ts`); workspace packages resolve
  to source via aliases so tests work before `npm run build`.
- Every HTTP contract has a test; static repo contracts are tested by reading
  files (see `test/docker-compose.test.ts`, `test/readme.test.ts`).
- CI (`.github/workflows/ci.yml`) runs `npm ci`, `npx tsc --noEmit`,
  `npm run build`, `npx vitest run` — all four must pass.
- Commit lockfile changes with manifest changes. Only commit work inside the
  repo; never edit git config.
- Never require Node above 22 (engines, Docker tags, docs).
- Keep `README.md`'s required headings and ≤10 numbered Quickstart steps;
  `test/readme.test.ts` pins them.
- Postgres defaults: db/user `kintsugi` on `127.0.0.1:5432`; password is
  required via `POSTGRES_PASSWORD` in `.env` (no hardcoded default);
  `DATABASE_URL` overrides. The v2 `/healthz` route never touches the DB.
- Tenant isolation: app connections use `createPool` (role `kintsugi_app`,
  `NOLOGIN NOSUPERUSER NOBYPASSRLS`); migrations/DDL use `createAdminPool`.
  Tenant-scoped queries go through `tenantScope(pool, tenantId)` (`db/tenant.ts`,
  delegating to `withTenant`) or `createTenantRepository` so RLS filters by
  `current_setting('app.tenant_id', true)::uuid` per transaction; auth session
  SQL also goes through `tenantScope` in `db/auth-repository.ts`.
  `npx vitest run test/tenant-isolation.test.ts` (or
  `npm test -- tenant-isolation`) proves it against a temp Postgres DB.
