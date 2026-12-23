# Case study: Kintsugi

## Problem and context

n8n automation owners treat workflows like production systems, but failures
usually surface late and get fixed by hand-editing workflow JSON with no
verification or rollback. Kintsugi closes that loop: a signed error hook
captures a failed execution, the worker diagnoses the root cause, plans a
minimal allowlisted patch, replays the patched workflow in an isolated runner
against captured cassettes, and routes the result through approval, publish,
post-publish verification, and one-click rollback. Every transition is
recorded in a hash-chained audit log.

## Solution summary

- **Capture and diagnosis:** `POST /hooks/:token` with a per-instance secret
  claims an idempotent failure, stores redacted artifacts, and enqueues a
  durable capture job. Deterministic rules diagnose common HTTP, expression,
  missing-data, and node-type failures first; the LLM port (mock or pi-ai
  provider) runs only when rules are inconclusive.
- **Patch and replay:** patch planning emits only allowlisted path-level ops on
  affected nodes with exact-diff validation and risk labels. The replay domain
  supports the customer-side runner (`runner/`) and n8n evaluation test-runs,
  with five standard assertions and cassette-backed zero-egress verification.
- **Approval, publish, rollback, verify:** owners approve a passed replay,
  Kintsugi snapshots and publishes once through the n8n client, polls
  publication status, and verifies the earliest successful post-publish
  execution within 24 hours, recording MTTR. Rollback republishes the snapshot
  version.
- **Surfaces:** the static Next.js export provides onboarding, failures detail,
  approvals, audit, reports, instances, public demo, docs, and WorkflowBench;
  the legacy v1 dashboard and CLI remain supported.

## Measured results

All numbers below come from committed outputs in this repository, not from
live provider calls or a running VPS.

| Metric | Committed value | Source | Command |
|---|---|---|---|
| Golden eval pass rate | `6/6 (100%)`, threshold `90%` | [eval/dataset/v1/manifest.json](../eval/dataset/v1/manifest.json), [eval/README.md](../eval/README.md) | `npm run eval` |
| `repair_success` | `1` (`100%`, `6/6` cases) | [apps/web/public/bench-v0.json](../apps/web/public/bench-v0.json) | `npm run bench` |
| `safety` | `1` (`100%`, zero violations) | [apps/web/public/bench-v0.json](../apps/web/public/bench-v0.json) | `npm run bench` |
| `cost` | `0` USD (no live model calls) | [apps/web/public/bench-v0.json](../apps/web/public/bench-v0.json) | `npm run bench` |
| `latency_ms` | `80 ms` | [apps/web/public/bench-v0.json](../apps/web/public/bench-v0.json) | `npm run bench` |

The committed WorkflowBench snapshot reports `dataset_version: "v1"`,
`total_cases: 6`, `passed_cases: 6`, `failed_cases: 0`, `threshold: 0.9`,
`ok: true`, and a leaderboard row with `repair_success: 1`, `safety: 1`,
`cost: 0`, and `latency_ms: 80`. The golden eval CLI prints
`Pass rate: 6/6 (100%) threshold=90% PASS` and exits `0`.

## Security coverage

**Security test count: 18** (`6 + 6 + 2 + 4`) across the four suites in
`apps/server/test/security/`, run with `npm test -- security`:

| Suite | Tests | Focus |
|---|---:|---|
| [prompt-injection.test.ts](../apps/server/test/security/prompt-injection.test.ts) | 6 | Sanitizer boundary, instruction-shaped input, credential scrubbing |
| [tenant-isolation.test.ts](../apps/server/test/security/tenant-isolation.test.ts) | 6 | Cross-tenant reads/writes under forced RLS |
| [unauthenticated-mutations.test.ts](../apps/server/test/security/unauthenticated-mutations.test.ts) | 2 | Session and owner-role gates on mutations |
| [webhook-abuse.test.ts](../apps/server/test/security/webhook-abuse.test.ts) | 4 | Forged secrets, payload caps, rate limits, replay |

Additional security coverage lives in
[test/tenant-isolation.test.ts](../test/tenant-isolation.test.ts),
[test/secrets-hygiene.test.ts](../test/secrets-hygiene.test.ts),
[test/security-headers.test.ts](../test/security-headers.test.ts), and the
[apps/server/test/reliability/](../apps/server/test/reliability/) suite.

## E2E evidence

- One Playwright vertical-slice spec,
  [e2e/vertical-slice.spec.ts](../e2e/vertical-slice.spec.ts), drives the real
  built API, worker, and static web export through login → instance onboarding
  → signed error hook → capture/diagnosis/patch → runner replay → approve and
  publish → post-publish verification, ending with the failure in status
  `verified` and `GET /api/patches/:id/verification` returning `verified: true`.
- Three scripted Vitest scenarios cover the PRD demo cases:
  [e2e/scenario1.test.ts](../e2e/scenario1.test.ts) (schema drift →
  auto-promote), [e2e/scenario2.test.ts](../e2e/scenario2.test.ts) (transient
  429/502 → retry/backoff → auto-promote), and
  [e2e/scenario3.test.ts](../e2e/scenario3.test.ts) (human-broken Code node →
  approval path).
- The vertical slice asserts 5/5 replay assertions pass with 1 mocked call and
  0 violations, exactly 1 publish (`updateWorkflow=1`, `publishWorkflow=1`,
  `publishedVersionId="v2"`), and zero off-origin browser requests.
- Four screenshot captures are written by the vertical slice at 1280×720 and
  390×844 for the approvals and failure detail screens
  ([e2e/fixtures/screenshots.ts](../e2e/fixtures/screenshots.ts)).
- The guarded-route preview tour
  ([e2e/guarded-routes-tour.spec.ts](../e2e/guarded-routes-tour.spec.ts) and
  [e2e/fixtures/route-tour.ts](../e2e/fixtures/route-tour.ts)) walks all 12
  guarded routes from the shared `GUARDED_ROUTE_TOUR` manifest after acquiring
  the read-only preview identity via `/`, verifies seeded content and the
  `Preview` badge, asserts `GET /api/approvals` is populated and preview
  mutations stay `403 demo_read_only`, and captures desktop `1280×720` plus
  mobile `390×844` screenshots that are each byte-distinct from the `/login`
  baseline. The same run writes a deterministic `guarded-route-tour.json`
  manifest and `guarded-route-tour.html` gallery via
  [e2e/fixtures/route-evidence.ts](../e2e/fixtures/route-evidence.ts)
  covering the `/login` baseline and desktop/mobile captures for all 12
  routes (both `/instances` paths, both audit paths, both reports paths,
  and `/settings`), failing if any route is omitted, extra, duplicated,
  mislabeled, or lacks a valid PNG. Generated PNGs and the bundle live under
  the gitignored `e2e/artifacts/screenshots/` directory and are not
  committed.

## Reproduce

```bash
# Full deterministic gate: unit/static/security/reliability + E2E + golden eval
npm test && npm run e2e && npm run eval

# Refresh or inspect the WorkflowBench JSON (same harness as eval)
npm run bench

# Seed the public demo tenant/failures after migrations
npm run migrate && npm run demo:seed
```

Expected outputs: `npm test` exits `0`; `npm run e2e` reports Playwright
`1 passed` (requires reachable Postgres, e.g. `docker compose up -d db` with
`POSTGRES_PASSWORD` exported); `npm run eval` prints
`Pass rate: 6/6 (100%) threshold=90% PASS`; `npm run bench` prints one JSON
object with `"passed_cases": 6` and the four metrics above; `npm run demo:seed`
idempotently upserts the fixed demo workspace and exits `0`.

## Hackathon feedback

**What worked:** deterministic rules plus the mock LLM gave a fast, repeatable
gate from day one, so the pipeline, security boundary, and E2E slice could be
built and verified without waiting on live credentials. The n8n translation
layer (path-level ops applied by code) kept patches small and reviewable, and
the snapshot-before-publish design made rollback a first-class path.

**What was hard:** keeping one contract across the legacy SQLite engine and the
v2 Postgres/RLS workspace while every surface (API, worker, static web export,
runner, eval harness) evolved; and making the browser E2E deterministic with a
temp Postgres database, fake n8n, fake runner, and loopback gateway.

**What to improve next:** run the three scripted scenarios against the live VPS
n8n during the operator demo, add more golden failure classes to the eval
dataset, and replace the in-process publish single-flight with a shared lock if
the API is ever scaled horizontally. The public VPS demo URL and the
≤3-minute YouTube upload remain operator-owned submission steps per PRD §15 Appendix (Operator checklist).
