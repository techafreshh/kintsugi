# ADR 0002 — Structured JSON logging for API and worker

## Context

Operators running the compose stack need container logs that can be parsed by
log shippers or simple shell tools. The API and worker entrypoints previously
used `console.log`/`console.error` with free-form text. Pulling in a logging
framework would add dependencies and startup cost to two small entrypoints.

## Decision

- Add a framework-free `apps/server/src/logging/` module exporting
  `createLogger` and `formatLogLine`.
- Every log call writes exactly one JSON object per line with required keys:
  `ts` (UTC ISO timestamp), `level` (`info`, `warn`, or `error`), `msg`, and
  `service` (`api` or `worker`). Caller-supplied fields are optional.
- `info` and `warn` write to stdout; `error` writes to stderr.
- Field values are normalized safely: `Error` becomes `{name, message, stack}`,
  BigInt becomes a string, dates become ISO strings, circular references become
  `[Circular]`, non-finite numbers become strings, and reserved keys cannot
  overwrite `ts`/`level`/`msg`/`service`.
- The API and worker entrypoints compose the logger once and keep their
  existing readiness substrings (`kintsugi api listening`,
  `kintsugi worker ready`) inside `msg`, so existing process waiters keep
  working. No global `console` monkey-patching is used.

## Consequences

- `docker compose logs api worker` yields parseable JSON lines without adding
  any runtime dependency or changing queue/domain modules.
- No secret values or environment dumps are logged; callers pass only safe
  fields. Field redaction beyond explicit caller choices is out of scope for
  this local observability layer.
- Log rotation, shipping, and retention remain the operator's responsibility.
