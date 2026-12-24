# Architecture

Kintsugi is a self-repairing agent for n8n. The v2 workspace splits the product
into a thin HTTP API, a foreground durable worker, a static Next.js web export,
Postgres with forced row-level security (RLS), tenant-prefixed artifact storage,
a customer-side replay runner, and a deterministic golden eval harness. The
legacy v1 receiver/orchestrator/dashboard path remains supported alongside it.
See [README.md](../README.md) for commands and [AGENTS.md](../AGENTS.md) for
module ownership.

## System diagram

```text
 Browser / API client
        │  same-origin http (loopback gateway or compose)
        ▼
 Next.js static web export (apps/web/app → apps/web/features, built to apps/web/out)
   public: /  /docs  /demo  /bench  /login
   authenticated: /app  /app/failures/:id  /app/instances  /app/approvals
                  /app/audit  /app/reports  /reports  /settings
        │  /api/*  /hooks/*  /api/auth/*
        ▼
 v2 API (apps/server/src/main.ts → app.ts → api/* route handlers)
   ├── auth session guard + owner/member role checks
   ├── domain routes: instances, failures, patches, approvals, replays,
   │                  verify-prod, audit, reports, demo, hooks, artifacts
   ├── Postgres 16 (RLS tenant scope via app.tenant_id; migrations 0001–0014)
   ├── artifact store (tenant/<tenant_id>/<artifact_id>)
   └── durable pg-boss queue (capture, replay, verify-prod, dead-letter)
                 │
                 ▼
 Foreground worker (apps/server/src/worker/main.ts)
   capture pipeline → diagnosis rules → LLM diagnosis fallback → patch planning
   → replay strategy → approval/publish sequence → post-publish verify-prod
        │                                  │
        │ decrypted instance key          │ rules → MockLLM / pi-ai OpenRouter·DeepSeek
        ▼                                  ▼
 n8n API client (apps/server/src/n8n)   LLM port (apps/server/src/llm)
        │
        ▼
 Customer n8n instance / fake n8n
        ▲
        │ short-TTL HS256 signed job token
 runner/ (customer-side) ── cassette mock proxy ── no live egress (unmatched = 599)

 Compose stack: db → one-shot migrate → api + worker + web
 Quality harnesses: npm run eval (golden dataset v1) · npm run e2e (Playwright + temp Postgres)
```

How it works: an n8n Error Trigger posts a failed execution to the signed hook
or an operator onboards an instance and sends a test failure. The API claims an
idempotent failure row and enqueues a durable `capture` job. For real hook
failures the worker fetches execution and workflow data through the tenant's
decrypted n8n credentials; synthetic test failures are captured offline from
their embedded marked workflow and failed execution fixture with no n8n fetch.
Capture redacts and sanitizes everything, stores deterministic artifacts,
diagnoses with deterministic rules first (LLM port only when rules are
inconclusive), plans a minimal allowlisted patch, and runs the replay strategy. The capture
job chains into patch planning, so a non-refused conclusive diagnosis advances
through `patching` to `patched`, while a refused diagnosis remains `diagnosed`
with `patch_refusal_reason` and no patch row. A passing replay unlocks
approval and publish; a follow-up successful execution marks the failure
`verified` with MTTR. A new failure whose deterministic fingerprint matches an
earlier failure links to the most recent prior failure and appends
`failure_linked` and `rollback_proposed` audit events with an advisory rollback
proposal targeting the prior patch; finalizing a fingerprint or recording a
patch re-evaluates later same-fingerprint failures so reversed completion order
still links them. The proposal never mutates prior rows or calls n8n, and
rollback still requires human approval. Every transition is
written to the hash-chained audit log.

## Lifecycle

```text
new → diagnosing → diagnosed → patching → patched → published → verified
                                                   │
                                                   ├── rolled_back
                                                   └── dismissed / sent_back / rejected
```

Replay status is tracked on the patch/replay records (`queued` → `passed`,
`failed`, or `error`) before publish. `POST /api/patches/:id/approve` requires a passed
replay, snapshots the pre-publish workflow, publishes once, and marks the
failure `published`. The durable `verify-prod` poll selects the earliest
successful post-publish execution within 24 hours and transitions
`published` → `verified`, recording `mttr_ms`. Rollback republishes the
snapshot version and marks `rolled_back`; a new same-fingerprint failure links
to the earlier failure and proposes rollback of an actionable prior repair
(excluding terminal `rejected`/`dismissed`/`rolled_back`/`sent_back` patches —
a never-published `sent_back` patch is not a rollback target) without executing
it. Dismissal is blocked from
`published`, `verified`, and `rolled_back`; the documented PRD §10.2
`POST /api/patches/:id/reject` route is the send-back endpoint (also exposed
at `/api/patches/:id/send-back` and approval aliases): it marks the reviewed
patch and approval `sent_back` with an `approval_sent_back` audit and returns
active failures to `diagnosed` while the sent-back patch stays terminal, with
`409` from `published`/`verified`/`rolled_back`/`dismissed`; the
`/app/approvals` queue exposes one Send back row action (listed as approve,
send back, or dismiss) while `/reject` remains the documented API alias; an
existing recurrence proposal targeting that patch is withdrawn to the
null-target shape.

## Component ownership

| Component | Location | Responsibility |
|---|---|---|
| API entrypoint | [apps/server/src/main.ts](../apps/server/src/main.ts) | Compose config + app, serve, signal drain |
| Unified runtime | `apps/server/src/runtime/`, [src/receiver/runtime.ts](../src/receiver/runtime.ts) | Embedded/external Postgres, migrations + demo seed, in-process API queue + durable worker, single-port `/api`,`/hooks`,`/healthz`,`/metrics` dispatch beside legacy routes |
| Route composition | [apps/server/src/app.ts](../apps/server/src/app.ts) | Register route modules, JSON 404/500 fallbacks |
| HTTP handlers | `apps/server/src/api/` | Parse/shape HTTP only; auth, validation, domain calls (including public `GET /metrics` and request/response counters) |
| Metrics registry | `apps/server/src/metrics/` | Framework-free in-process Prometheus counters and deterministic text rendering |
| Domain modules | `apps/server/src/{auth,failures,capture,pipeline,replay,approvals,publish,verify-prod,audit,reports,instances,demo,llm,queue,artifacts,logging,security}/` | Framework-free rules and use cases over injected ports |
| SQL and migrations | `apps/server/src/db/`, `apps/server/migrations/` | `pg` access, `tenantScope` RLS transactions, ordered DDL |
| Worker | [apps/server/src/worker/main.ts](../apps/server/src/worker/main.ts), `worker/handlers/` | Consume durable queues and run pipeline stages |
| Web app | [apps/web/app/layout.tsx](../apps/web/app/layout.tsx), `apps/web/features/` | Static-exported UI screens; no data fetching in layouts |
| Shared contracts | `packages/shared/`, `packages/core/` | Pure health/CSP/session/route contracts and sanitize/redact/diff/patch/tier logic |
| Replay runner | [runner/src/main.ts](../runner/src/main.ts), [runner/src/index.ts](../runner/src/index.ts), `runner/` | Standalone customer-side signed-token job server and one-click CLI; the worker imports the package barrel for its embedded loopback-only local backend when `KINTSUGI_RUNNER_URL` is blank |
| Eval harness | `eval/`, [eval/README.md](../eval/README.md) | Golden dataset v1, WorkflowBench metrics, no live services |
| E2E harness | [e2e/vertical-slice.spec.ts](../e2e/vertical-slice.spec.ts), `e2e/fixtures/` | Playwright vertical slice over temp Postgres, fake n8n, fake runner |
| Deployment | [docker-compose.yml](../docker-compose.yml), `apps/server/Dockerfile`, `apps/web/Dockerfile`, `docs/adr/` | Container builds, compose profiles, backups, uptime, logs |
| Legacy v1 | `src/receiver/`, `src/orchestrator/`, `src/store/`, `src/sandbox/` | Original SQLite-backed repair engine and `/dashboard` |

Module boundaries follow the dependency direction in [AGENTS.md](../AGENTS.md):
UI → feature transport → domain; domain code never imports React/Next, HTTP
framework code, or SQL. `packages/core` and `packages/shared` stay pure with no
Node I/O.

## Trust boundaries

- **Untrusted input sanitizer:** payloads, error text, and execution data pass
  through `packages/core/src/sanitize.ts` and the server adapters before any
  LLM prompt; invisible characters and instruction-shaped lines are stripped or
  flagged. Prompt builders wrap data in a single escaped `<data>` boundary.
- **Credentials never cross the repairer:** `credentials` blocks are dropped at
  every depth, secret-shaped strings are redacted, and stored n8n API keys are
  AES-256-GCM envelope encrypted with tenant/instance AAD and decrypted only in
  memory by the n8n client.
- **Tenant isolation:** app connections use the least-privilege `kintsugi_app`
  role; tenant-scoped SQL runs inside `tenantScope` transactions that set
  `app.tenant_id`, and forced RLS policies filter every tenant table. The
  public `/demo` and `/api/demo` routes expose safe projections only.
- **Authenticated mutations and owner role:** approvals, rollbacks, instance
  changes, and artifact reads require a session; approval/rollback/send-back/
  dismiss (and the `/reject` send-back alias) require the owner role. Public webhook intake requires the per-hook
  secret, enforces payload caps and rate limits, and is idempotent per
  execution id; a new failure claim appends one secret-free `failure_captured`
  audit event only after the failure row, artifact write, and capture job
  enqueue succeed, so compensated claims, duplicates, and rejected requests
  write none. Owner-managed `POST /api/users` creation appends one secret-free
  `user_created` audit event in the same tenant transaction with the
  authenticated owner user id as `actor` and the new user id as `target`;
  duplicate, invalid, unauthorized, and forbidden requests write none.
- **Audit integrity:** `audit_events` is append-only with canonical sorted-key
  hashing and `prev_hash` chaining under a per-tenant advisory lock;
  `GET /api/audit/verify` recomputes the chain.
- **Runner isolation:** Kintsugi-hosted server code never mounts a container
  runtime socket. With `KINTSUGI_RUNNER_URL` blank the worker uses the
  embedded deterministic local runner backend directly through
  `@kintsugi/runner` (loopback cassette proxy only; the Docker backend module
  stays lazy and unloaded). The customer-side `runner/` verifies short-TTL
  HS256 signed job tokens, runs an ephemeral network-isolated n8n container
  when Docker is available (loopback-only local fallback otherwise), routes
  outbound HTTP through the cassette mock proxy, and records unmatched URLs as
  `599` violations instead of live egress.

## Legacy v1 path

The legacy repair engine stays available for compatibility and for the
dashboard/traces checklist: `POST /error-hook` enters `src/receiver/app.ts`,
persists a repair event in the `node:sqlite` store (`src/store/store.ts`), and
the worker loop (`src/orchestrator/orchestrator.ts` + `worker.ts`) runs
view → diagnose → patch → sandbox verify → deterministic tier (`src/pipeline/`)
→ act. The legacy htmx dashboard is served at `GET /dashboard` with
`GET /dashboard/feed` and `GET /dashboard/events/:id` detail fragments
(diagnosis, diff, verification log, agent traces, approve/reject/revert
buttons). The legacy receiver (`src/receiver/app.ts`, `npm start`) hosts the
built web export at `/` and keeps `/dashboard` for the legacy UI while
composing the unified runtime (`apps/server/src/runtime/`, `src/receiver/runtime.ts`):
Postgres (external when reachable, embedded loopback cluster otherwise),
migrations, demo seeding, the v2 API queue + durable worker, and one port that
dispatches `/api/*`, `/hooks/*`, `/healthz`, and `/metrics` to the v2 app and
everything else to the legacy app. The v2 API entrypoint (`apps/server/src/app.ts`)
still serves only the API routes, `/healthz`, and `/metrics`. The legacy pure modules re-export
`packages/core` shims so both paths share sanitization, redaction, diff, and
patch validation rules. The receiver/CLI entrypoints remain documented in
[README.md](../README.md).
