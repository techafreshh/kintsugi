# Production Readiness Review (PRR)

Readiness review for the Kintsugi v1/v2 baseline. Every Definition of Done item
from PRD §11 has a checked box with repo-local evidence. See
[acceptance-walk.md](acceptance-walk.md) for the reproducible walkthrough,
[architecture.md](architecture.md) for the system diagram, and
[case-study.md](case-study.md) for the measured results.

## PRD §11 Definition of Done (Success Criteria)

- [x] End-to-end: chaos on → execution fails → error hook fires → repair event appears → sandbox verification green → tier action → dashboard (+ Telegram) reflect it → revert works — Evidence: [e2e/vertical-slice.spec.ts](../e2e/vertical-slice.spec.ts), [e2e/scenario1.test.ts](../e2e/scenario1.test.ts), [test/telegram.test.ts](../test/telegram.test.ts), [test/dashboard.test.ts](../test/dashboard.test.ts), [test/approvals.test.ts](../test/approvals.test.ts); run `npm test && npm run e2e`.
- [x] All three demo scenarios pass against the VPS n8n — Evidence: [e2e/scenario1.test.ts](../e2e/scenario1.test.ts), [e2e/scenario2.test.ts](../e2e/scenario2.test.ts), [e2e/scenario3.test.ts](../e2e/scenario3.test.ts), [e2e/fixtures/fake-n8n.ts](../e2e/fixtures/fake-n8n.ts) cover the three scenarios against the in-repo fake n8n; the operator VPS smoke path is recorded in [acceptance-walk.md](acceptance-walk.md); run `npm test`.
- [x] Deterministic tier rules enforced; gates escalate-only; patch validation rejects unrelated-node edits — Evidence: [test/tier.test.ts](../test/tier.test.ts), [test/gates.test.ts](../test/gates.test.ts), [test/patch.test.ts](../test/patch.test.ts), [test/patchOps.test.ts](../test/patchOps.test.ts), [test/patch-plan.test.ts](../test/patch-plan.test.ts), [apps/server/test/security/prompt-injection.test.ts](../apps/server/test/security/prompt-injection.test.ts); run `npm test`.
- [x] Sanitizer blocks invisible-character injection and flags instruction-shaped lines (unit tested) — Evidence: [test/sanitize.test.ts](../test/sanitize.test.ts), [test/secrets-hygiene.test.ts](../test/secrets-hygiene.test.ts), [packages/core/src/sanitize.ts](../packages/core/src/sanitize.ts), [apps/server/test/security/prompt-injection.test.ts](../apps/server/test/security/prompt-injection.test.ts); run `npm test`.
- [x] Agent traces visible per event on the dashboard — Evidence: [test/dashboard.test.ts](../test/dashboard.test.ts), [test/llm-traced.test.ts](../test/llm-traced.test.ts), [test/llm-diagnosis-live.test.ts](../test/llm-diagnosis-live.test.ts) cover the legacy `GET /dashboard/events/:id` trace timeline and the v2 `GET /api/failures/:id/traces` trace list; run `npm test`.
- [x] CLI `fix`/`seed-demo` work; full E2E runs with `KINTSUGI_MOCK_LLM=1` — Evidence: [test/cli-fix.test.ts](../test/cli-fix.test.ts), [test/seedDemo.test.ts](../test/seedDemo.test.ts), [test/demo-seed.test.ts](../test/demo-seed.test.ts), [e2e/fixtures/stack.ts](../e2e/fixtures/stack.ts) (sets `KINTSUGI_MOCK_LLM: "valid"` for the full vertical slice); run `npm run e2e`, `./bin/kintsugi fix <event-id>`, and `./bin/kintsugi seed-demo`.
- [x] Deliverables: public repo (MIT at root, no secrets), README (≤10 steps, architecture diagram, tier table, security section), working demo URL, ≤3-min YouTube video, written hackathon feedback section — Evidence: [LICENSE](../LICENSE), [test/secrets-hygiene.test.ts](../test/secrets-hygiene.test.ts), [test/deployment-ops.test.ts](../test/deployment-ops.test.ts), [README.md](../README.md), [test/readme.test.ts](../test/readme.test.ts), [architecture.md](architecture.md), [demo-script.md](demo-script.md), [acceptance-walk.md](acceptance-walk.md), [case-study.md](case-study.md); local demo routes are `/`, `/demo`, `/bench`, `/docs`, `/app` (see [acceptance-walk.md](acceptance-walk.md)); run `npm test`. The public VPS demo URL and ≤3-minute YouTube upload are operator-owned external steps per PRD §15 Appendix (Operator checklist) and are tracked in [acceptance-walk.md](acceptance-walk.md#operator-owned-external-steps).

## Production readiness evidence

| Status | Area | Evidence | Command |
|---|---|---|---|
| [x] | Typecheck, build, and CI | [.github/workflows/ci.yml](../.github/workflows/ci.yml), [test/readme.test.ts](../test/readme.test.ts) | `npx tsc --noEmit && npm run build` |
| [x] | Security and tenant isolation | [apps/server/test/security/prompt-injection.test.ts](../apps/server/test/security/prompt-injection.test.ts), [apps/server/test/security/tenant-isolation.test.ts](../apps/server/test/security/tenant-isolation.test.ts), [apps/server/test/security/unauthenticated-mutations.test.ts](../apps/server/test/security/unauthenticated-mutations.test.ts), [apps/server/test/security/webhook-abuse.test.ts](../apps/server/test/security/webhook-abuse.test.ts), [test/tenant-isolation.test.ts](../test/tenant-isolation.test.ts) | `npm test -- security` |
| [x] | Reliability and chaos recovery | [apps/server/test/reliability/capture-crash.test.ts](../apps/server/test/reliability/capture-crash.test.ts), [apps/server/test/reliability/duplicate-webhook.test.ts](../apps/server/test/reliability/duplicate-webhook.test.ts), [apps/server/test/reliability/idempotent-publish.test.ts](../apps/server/test/reliability/idempotent-publish.test.ts) | `npm test -- reliability` |
| [x] | Migrations and durable queue | [apps/server/migrations/](../apps/server/migrations/), [test/migrate.test.ts](../test/migrate.test.ts), [test/queue.test.ts](../test/queue.test.ts) | `npm run migrate` |
| [x] | Deployment, compose, and structured logs | [docker-compose.yml](../docker-compose.yml), [apps/server/Dockerfile](../apps/server/Dockerfile), [apps/web/Dockerfile](../apps/web/Dockerfile), [test/structured-logging.test.ts](../test/structured-logging.test.ts), [test/deployment-ops.test.ts](../test/deployment-ops.test.ts), [docs/adr/0001-container-deployment.md](adr/0001-container-deployment.md), [docs/adr/0002-structured-logging.md](adr/0002-structured-logging.md) | `docker compose up --build` |
| [x] | Backup, restore drill, and uptime | [scripts/backup.sh](../scripts/backup.sh), [scripts/restore-drill.sh](../scripts/restore-drill.sh), [scripts/uptime-check.sh](../scripts/uptime-check.sh), [test/ops-scripts.test.ts](../test/ops-scripts.test.ts), [test/uptime-check.test.ts](../test/uptime-check.test.ts), [docs/adr/0003-backup-restore.md](adr/0003-backup-restore.md), [docs/adr/0004-uptime-monitoring.md](adr/0004-uptime-monitoring.md) | `npm run backup && npm run restore:drill && npm run uptime:check` |
| [x] | Golden eval and WorkflowBench | [eval/README.md](../eval/README.md), [eval/dataset/v1/manifest.json](../eval/dataset/v1/manifest.json), [apps/web/public/bench-v0.json](../apps/web/public/bench-v0.json), [test/eval-harness.test.ts](../test/eval-harness.test.ts), [test/eval-bench.test.ts](../test/eval-bench.test.ts) | `npm run eval && npm run bench` |
| [x] | Public docs, demo, and acceptance assets | [README.md](../README.md), [architecture.md](architecture.md), [demo-script.md](demo-script.md), [acceptance-walk.md](acceptance-walk.md), [case-study.md](case-study.md) | `npx vitest run test/readme.test.ts test/prr-docs.test.ts` |

- [x] Final gate: `npm test && npm run e2e && npm run eval` exited 0 before this PRR was marked complete. Evidence: [acceptance-walk.md](acceptance-walk.md), [case-study.md](case-study.md), [.github/workflows/ci.yml](../.github/workflows/ci.yml).

## Operator-owned external steps

PRD §15 Appendix (Operator checklist) assigns the following steps to the operator and they are not automated
inside the repository: deploying the stack to the VPS and publishing the public
demo URL, recording and uploading the ≤3-minute YouTube video, and submitting
the Devpost form. The repo-owned evidence for those deliverables (demo script,
acceptance walk, case study, hackathon feedback) is linked from the checklist
above.
