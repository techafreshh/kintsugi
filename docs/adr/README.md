# Architecture Decision Records

Operator-facing decisions for the Kintsugi v2 deployment (issue #116).

| ADR | Decision |
|---|---|
| [0001](0001-container-deployment.md) | Container images, compose topology, profiles, and database wiring |
| [0002](0002-structured-logging.md) | JSON-lines structured logging for the API and worker |
| [0003](0003-backup-restore.md) | Restic backup of Postgres and artifacts plus a temporary-database restore drill |
| [0004](0004-uptime-monitoring.md) | External `/healthz` uptime check and optional compose sidecar |
| [0005](0005-opentelemetry-tracing.md) | OpenTelemetry-compatible spans, W3C trace propagation, span logs, and OTLP/HTTP JSON export |
