# ADR 0004 — External `/healthz` uptime monitoring

## Context

The v2 API exposes a DB-free readiness endpoint `GET /healthz` returning
`200 {"ok":true}`. Operators need a simple check they can run from cron,
systemd, or a container sidecar without adding alerting or paging logic to the
application.

## Decision

- `scripts/uptime-check.mjs` performs one HTTP GET of `/healthz` (default
  `http://127.0.0.1:${PORT:-8080}/healthz`, override with
  `KINTSUGI_HEALTH_URL`), requires HTTP 200 and JSON with `ok === true`, logs
  one JSON line with `level` and `msg`, and exits `0` on success or `1` on
  network, status, timeout, or body failure.
- `KINTSUGI_UPTIME_TIMEOUT_SECONDS` (default 5) bounds each request.
  `KINTSUGI_UPTIME_INTERVAL_SECONDS` (default 60) controls `--loop` polling.
- `scripts/uptime-check.sh` loads `.env` (without overriding exported values)
  and execs the Node checker for host cron/systemd use; the
  `npm run uptime:check` alias invokes this wrapper.
- The optional compose `ops` profile runs the same module in `--loop` mode on
  a pinned `node:22.23.4-slim` image, mounting `./scripts` read-only and
  depending on the `api` service being healthy.

## Consequences

- Monitoring stays external: failures can trigger cron mail, systemd restart
  policies, or container restart policies without adding in-app alerting.
- The check validates the public wire contract, not database connectivity
  (healthz intentionally never touches Postgres); database health is covered by
  the compose `db` healthcheck and migration job.
- Operators choosing not to run the `ops` profile pay no runtime cost.
