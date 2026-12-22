# ADR 0005: OpenTelemetry-compatible tracing over W3C Trace Context and OTLP/HTTP JSON

## Context

The v2 API and durable worker already emit structured JSON logs (ADR 0002) and
serve in-process Prometheus counters at `GET /metrics` (issue #350). Issue #423
requires OpenTelemetry-compatible spans, trace ids, and span emission in the
live runtime without regressing the metrics scrape contract or adding a large
SDK/auto-instrumentation dependency tree to a small Node 22 service.

## Decision

Implement a dependency-free tracing layer:

- `packages/shared/src/trace-context.ts` owns pure W3C `traceparent` and
  `tracestate` parsing, validation, and formatting (version `00` lowercase hex,
  non-zero ids, `ff` rejected, future versions accepted when well-formed).
- `apps/server/src/tracing/` owns async-local active span context, env parsing
  (`OTEL_*`), span lifecycle/id generation, span logs, and HTTP/trace header
  helpers. HTTP handlers (the v2 Hono app and unified fallback) create one
  `server` span per request and return `traceparent`, `x-trace-id`, and
  `x-span-id` headers with a validated `tracestate` echo. Worker queue consumers
  create one `consumer` span per job batch and outbound n8n calls propagate the
  active `traceparent`/`tracestate`.
- Completed spans are emitted as structured `msg: "span"` JSON log lines with
  `trace_id`/`span_id` correlation, and exported best-effort as OTLP/HTTP JSON
  (`POST /v1/traces`, `Content-Type: application/json`) when an OTLP endpoint is
  configured (`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` verbatim or
  `OTEL_EXPORTER_OTLP_ENDPOINT` plus `/v1/traces`). `OTEL_TRACES_EXPORTER=none`
  suppresses span logs and export; graceful shutdown flushes in-flight exports.
- Active trace context is injected into every structured log line inside a span;
  webhook token paths are masked as `/hooks/:token` and query strings/bodies
  are never logged. Prometheus metrics, metric names, and `/metrics` output are
  unchanged.

Rejected: adding `@opentelemetry/sdk-node` plus auto-instrumentations (large
transitive tree, lockfile churn, ESM/Postgres init complexity) and OTLP
gRPC/protobuf transport (JSON is a spec-defined OTLP/HTTP encoding).

## Consequences

- Span emission and propagation are spec-shaped (W3C Trace Context + OTLP/HTTP
  JSON) with no new npm dependencies and no collector requirement to boot.
- Export is immediate per completed span, best-effort, and unsampled (all spans
  recorded); there is no batching queue, sampling configuration, or gRPC
  transport.
- Spans cover HTTP requests (v2 app and unified fallback) and durable worker
  job batches only; internal domain services, LLM/runner calls, and the legacy
  v1 orchestrator are not instrumented as child spans beyond the n8n header
  propagation seam.
- Operators opt into collection by setting an OTLP endpoint; blank config
  keeps trace headers and structured span logs without external network calls.
