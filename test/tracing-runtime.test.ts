import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { PROMETHEUS_CONTENT_TYPE } from "@kintsugi/shared";
import { createApp } from "../apps/server/src/app.js";
import type { ArtifactReader } from "../apps/server/src/api/artifacts.js";
import type {
  ArtifactStore,
  OpenArtifact,
} from "../apps/server/src/artifacts/index.js";
import type {
  AuthContext,
  AuthService,
} from "../apps/server/src/auth/service.js";
import type { WebhookCaptureService } from "../apps/server/src/capture/webhook.js";
import {
  createLogger,
  type Logger,
} from "../apps/server/src/logging/index.js";
import { createUnifiedDispatcher } from "../apps/server/src/runtime/unified.js";
import {
  applyTraceHeaders,
  createSpanLogEmitter,
  createTelemetry,
  loadTracingConfig,
  parseOtlpHeaders,
  spanLogFields,
  spanPath,
  startHttpTrace,
  toOtlpTraceRequest,
  type SpanRecord,
} from "../apps/server/src/tracing/index.js";
import { currentSpanContext } from "../apps/server/src/tracing/context.js";
import { runWithSpanContext } from "../apps/server/src/tracing/context.js";
import { traceConsumers } from "../apps/server/src/worker/tracing.js";
import type {
  Consumer,
  MetadataJob,
} from "../apps/server/src/worker/handlers/types.js";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const PARENT_ID = "00f067aa0ba902b7";
const SPAN_ID = "b7ad6b7169203331";

function captureLogger(service = "api"): {
  logger: Logger;
  out: string[];
  err: string[];
  records(): Array<Record<string, unknown>>;
} {
  const out: string[] = [];
  const err: string[] = [];
  const logger = createLogger({
    service,
    sinks: {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
    now: () => new Date("2026-03-10T09:10:00.000Z"),
  });
  return {
    logger,
    out,
    err,
    records: () =>
      [...out, ...err].map(
        (line) => JSON.parse(line) as Record<string, unknown>,
      ),
  };
}

function capturingFetch(onCall?: (url: string, init: RequestInit) => void) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    onCall?.(call.url, call.init);
    return new Response("{}", {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { calls, fetchFn };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("tracing config", () => {
  it("defaults safely with no env and keeps span logs on", () => {
    expect(loadTracingConfig({}, "api")).toEqual({
      serviceName: "api",
      exporter: "otlp",
      headers: {},
      timeoutMs: 10000,
      exportOtlp: false,
      emitSpanLog: true,
    });
  });

  it("prefers per-signal endpoint, headers, timeout, and service name", () => {
    const config = loadTracingConfig(
      {
        OTEL_SERVICE_NAME: " custom ",
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://base:4318/",
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://signals:9999/custom/traces",
        OTEL_EXPORTER_OTLP_HEADERS: "authorization=base,shared=base",
        OTEL_EXPORTER_OTLP_TRACES_HEADERS:
          "x-api-key=secret%20value,tenant=one,invalid",
        OTEL_EXPORTER_OTLP_TIMEOUT: "5000",
        OTEL_EXPORTER_OTLP_TRACES_TIMEOUT: "2500",
      },
      "api",
    );
    expect(config.serviceName).toBe("custom");
    expect(config.endpoint).toBe("http://signals:9999/custom/traces");
    expect(config.headers).toEqual({
      "x-api-key": "secret value",
      tenant: "one",
    });
    expect(config.timeoutMs).toBe(2500);
    expect(config.exportOtlp).toBe(true);
    expect(config.emitSpanLog).toBe(true);
  });

  it("appends /v1/traces to the generic endpoint and falls back on invalid values", () => {
    const config = loadTracingConfig({
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318///",
      OTEL_EXPORTER_OTLP_HEADERS: "x-token=abc,other=two",
      OTEL_EXPORTER_OTLP_TIMEOUT: "not-a-number",
      OTEL_EXPORTER_OTLP_TRACES_TIMEOUT: "-5",
    });
    expect(config.endpoint).toBe("http://collector:4318/v1/traces");
    expect(config.headers).toEqual({ "x-token": "abc", other: "two" });
    expect(config.timeoutMs).toBe(10000);
    expect(config.exportOtlp).toBe(true);
  });

  it("falls back to the generic timeout when the per-signal timeout is invalid", () => {
    const config = loadTracingConfig({
      OTEL_EXPORTER_OTLP_TIMEOUT: "5000",
      OTEL_EXPORTER_OTLP_TRACES_TIMEOUT: "not-a-number",
    });
    expect(config.timeoutMs).toBe(5000);
  });

  it("enables otlp export with the default endpoint when explicitly selected", () => {
    const config = loadTracingConfig({ OTEL_TRACES_EXPORTER: "OTLP" });
    expect(config.exporter).toBe("otlp");
    expect(config.endpoint).toBe("http://localhost:4318/v1/traces");
    expect(config.exportOtlp).toBe(true);
    expect(config.emitSpanLog).toBe(true);
  });

  it("suppresses span logs and export when OTEL_TRACES_EXPORTER=none", () => {
    const config = loadTracingConfig({
      OTEL_TRACES_EXPORTER: "none",
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318",
      OTEL_SERVICE_NAME: "api",
    });
    expect(config.exporter).toBe("none");
    expect(config.emitSpanLog).toBe(false);
    expect(config.exportOtlp).toBe(false);
    expect(config.endpoint).toBeUndefined();
  });

  it("parses OTLP header pairs without throwing on malformed entries", () => {
    expect(parseOtlpHeaders("a=1,b=two%2Cparts,,broken,=x,c=3=4")).toEqual({
      a: "1",
      b: "two,parts",
      c: "3=4",
    });
  });
});

describe("OTLP JSON mapping", () => {
  it("maps span records to canonical resourceSpans/scopeSpans/spans JSON", () => {
    const record: SpanRecord = {
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      parentSpanId: PARENT_ID,
      traceFlags: "01",
      name: "GET /healthz",
      kind: "server",
      startTimeUnixNano: "1000000000",
      endTimeUnixNano: "1042000000",
      attributes: {
        zeta: "last",
        alpha: 200,
        ratio: 1.5,
        ok: true,
      },
      status: { code: "error", message: "request_failed" },
    };
    const payload = toOtlpTraceRequest([record], { serviceName: "api" });
    const resourceSpan = payload.resourceSpans[0];
    expect(resourceSpan?.resource.attributes).toEqual([
      { key: "service.name", value: { stringValue: "api" } },
      { key: "telemetry.sdk.name", value: { stringValue: "kintsugi" } },
      { key: "telemetry.sdk.language", value: { stringValue: "nodejs" } },
    ]);
    expect(resourceSpan?.scopeSpans[0]?.scope).toEqual({ name: "kintsugi" });
    const span = resourceSpan?.scopeSpans[0]?.spans[0];
    expect(span).toMatchObject({
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      parentSpanId: PARENT_ID,
      name: "GET /healthz",
      kind: 2,
      startTimeUnixNano: "1000000000",
      endTimeUnixNano: "1042000000",
      status: { code: 2, message: "request_failed" },
    });
    expect(span?.attributes).toEqual([
      { key: "alpha", value: { intValue: "200" } },
      { key: "ok", value: { boolValue: true } },
      { key: "ratio", value: { doubleValue: 1.5 } },
      { key: "zeta", value: { stringValue: "last" } },
    ]);
    expect("parentSpanId" in (toOtlpTraceRequest([{ ...record, parentSpanId: undefined, status: { code: "unset" } }], { serviceName: "api" }).resourceSpans[0]?.scopeSpans[0]?.spans[0] ?? {})).toBe(false);
  });
});

describe("telemetry spans and OTLP export", () => {
  it("creates spans, exports OTLP JSON with headers, and is idempotent on end", async () => {
    const captured = capturingFetch();
    const emitted: SpanRecord[] = [];
    const ticks = [1000, 1042];
    const telemetry = createTelemetry({
      env: {
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318/",
        OTEL_EXPORTER_OTLP_TRACES_HEADERS: "x-token=abc,tenant=one",
        OTEL_EXPORTER_OTLP_TRACES_TIMEOUT: "2500",
      },
      serviceName: "api",
      fetchFn: captured.fetchFn,
      now: () => ticks.shift() ?? 1042,
      generateIds: () => ({ traceId: TRACE_ID, spanId: SPAN_ID }),
      onSpan: (record) => emitted.push(record),
    });
    const span = telemetry.startSpan({
      name: "GET /healthz",
      kind: "server",
      attributes: { "http.request.method": "GET", "url.path": "/healthz" },
    });
    span.setAttribute("http.response.status_code", 200);
    span.setStatus("ok");
    span.end();
    span.end();
    await telemetry.flush();

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      name: "GET /healthz",
      kind: "server",
      startTimeUnixNano: "1000000000",
      endTimeUnixNano: "1042000000",
      attributes: {
        "http.request.method": "GET",
        "url.path": "/healthz",
        "http.response.status_code": 200,
      },
      status: { code: "ok" },
    });
    expect(captured.calls).toHaveLength(1);
    const call = captured.calls[0]!;
    expect(call.url).toBe("http://collector:4318/v1/traces");
    expect(call.init.method).toBe("POST");
    expect(call.init.headers).toMatchObject({
      "Content-Type": "application/json",
      "x-token": "abc",
      tenant: "one",
    });
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(call.init.body)) as {
      resourceSpans: Array<{
        scopeSpans: Array<{
          spans: Array<Record<string, unknown>>;
        }>;
      }>;
    };
    const exported = body.resourceSpans[0]?.scopeSpans[0]?.spans[0];
    expect(exported).toMatchObject({
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      name: "GET /healthz",
      kind: 2,
      startTimeUnixNano: "1000000000",
      endTimeUnixNano: "1042000000",
      status: { code: 1 },
    });
  });

  it("inherits trace ids and parent span ids from active and explicit parents", () => {
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const parent = telemetry.startSpan({ name: "parent", kind: "server" });
    const child = runWithSpanContext(parent.context, () =>
      telemetry.startSpan({ name: "child", kind: "internal" }),
    );
    expect(child.context.traceId).toBe(parent.context.traceId);
    expect(child.context.parentSpanId).toBe(parent.context.spanId);
    expect(child.context.spanId).not.toBe(parent.context.spanId);

    const incoming = telemetry.startSpan({
      name: "incoming",
      kind: "server",
      parent: {
        traceId: TRACE_ID,
        spanId: PARENT_ID,
        traceFlags: "00",
        tracestate: "vendor=abc",
      },
    });
    expect(incoming.context.traceId).toBe(TRACE_ID);
    expect(incoming.context.parentSpanId).toBe(PARENT_ID);
    expect(incoming.context.traceFlags).toBe("00");
    expect(incoming.context.tracestate).toBe("vendor=abc");
    incoming.end();
    expect(emitted[0]?.traceId).toBe(TRACE_ID);
    expect(emitted[0]?.parentSpanId).toBe(PARENT_ID);
    child.end();
  });

  it("caps attributes and string values", () => {
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const span = telemetry.startSpan({ name: "attrs" });
    for (let index = 0; index < 80; index += 1) {
      span.setAttribute(`key_${index}`, "x".repeat(1200));
    }
    span.end();
    const attributes = emitted[0]?.attributes ?? {};
    expect(Object.keys(attributes)).toHaveLength(64);
    expect((attributes.key_0 as string).length).toBe(1024);
    expect(attributes.key_79).toBeUndefined();
  });

  it("swallows export failures and flush awaits pending exports", async () => {
    const gate = deferred();
    const started = deferred();
    const telemetry = createTelemetry({
      env: { OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector.invalid" },
      serviceName: "api",
      fetchFn: (async () => {
        started.resolve();
        await gate.promise;
        throw new Error("collector down");
      }) as typeof fetch,
    });
    const span = telemetry.startSpan({ name: "pending" });
    span.end();
    await started.promise;
    let flushed = false;
    const flushPromise = telemetry.flush().then(() => {
      flushed = true;
    });
    await Promise.resolve();
    expect(flushed).toBe(false);
    gate.resolve();
    await flushPromise;
    expect(flushed).toBe(true);
  });

  it("suppresses onSpan and export when exporter is none", async () => {
    const captured = capturingFetch();
    let callbacks = 0;
    const telemetry = createTelemetry({
      env: {
        OTEL_TRACES_EXPORTER: "none",
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318",
      },
      fetchFn: captured.fetchFn,
      onSpan: () => {
        callbacks += 1;
      },
    });
    const span = telemetry.startSpan({ name: "disabled" });
    span.end();
    await telemetry.flush();
    expect(callbacks).toBe(0);
    expect(captured.calls).toHaveLength(0);
  });
});

describe("span logs and HTTP trace helpers", () => {
  it("maps span records to snake_case structured log fields", () => {
    const fields = spanLogFields({
      traceId: TRACE_ID,
      spanId: SPAN_ID,
      parentSpanId: PARENT_ID,
      traceFlags: "01",
      name: "GET /healthz",
      kind: "server",
      startTimeUnixNano: "1000000000",
      endTimeUnixNano: "1042000000",
      attributes: { "url.path": "/healthz" },
      status: { code: "error" },
    });
    expect(fields).toEqual({
      trace_id: TRACE_ID,
      span_id: SPAN_ID,
      parent_span_id: PARENT_ID,
      traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
      trace_flags: "01",
      name: "GET /healthz",
      kind: "server",
      start_time_unix_nano: "1000000000",
      end_time_unix_nano: "1042000000",
      duration_ms: 42,
      status: "error",
      status_code: 2,
      attributes: { "url.path": "/healthz" },
    });
  });

  it("logs child span ids when ending inside an ambient parent context", () => {
    const captured = captureLogger("api");
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: createSpanLogEmitter(captured.logger),
    });
    const parent = telemetry.startSpan({ name: "parent" });
    const child = runWithSpanContext(parent.context, () =>
      telemetry.startSpan({ name: "child" }),
    );
    runWithSpanContext(parent.context, () => {
      child.end();
      parent.end();
    });
    const spanLogs = captured.records().filter((record) => record.msg === "span");
    expect(spanLogs).toHaveLength(2);
    const childLog = spanLogs.find((record) => record.name === "child");
    const parentLog = spanLogs.find((record) => record.name === "parent");
    expect(childLog).toMatchObject({
      trace_id: child.context.traceId,
      span_id: child.context.spanId,
      parent_span_id: parent.context.spanId,
    });
    expect(parentLog).toMatchObject({
      trace_id: parent.context.traceId,
      span_id: parent.context.spanId,
    });
  });

  it("masks hook tokens and strips query strings/control characters", () => {
    expect(spanPath("/hooks/secret-token-123?x=1")).toBe("/hooks/:token");
    expect(spanPath("/healthz?verbose=1")).toBe("/healthz");
    expect(spanPath("/api/\u0000demo\n")).toBe("/api/demo");
    expect(spanPath("")).toBe("/");
  });

  it("emits an error request log and span status when the handler throws", async () => {
    const capturedLogger = captureLogger("api");
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const trace = startHttpTrace(
      telemetry,
      {
        method: "post",
        path: "/hooks/secret-token-123?x=1",
        headers: {
          traceparent: `00-${TRACE_ID}-${PARENT_ID}-01`,
          tracestate: "vendor=abc",
        },
      },
      capturedLogger.logger,
    );
    await expect(
      trace.run(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    expect(trace.responseHeaders).toEqual({
      traceparent: `00-${TRACE_ID}-${trace.spanId}-01`,
      "x-trace-id": TRACE_ID,
      "x-span-id": trace.spanId,
      tracestate: "vendor=abc",
    });
    expect(emitted[0]).toMatchObject({
      traceId: TRACE_ID,
      parentSpanId: PARENT_ID,
      name: "POST /hooks/:token",
      kind: "server",
      status: { code: "error" },
      attributes: {
        "http.request.method": "POST",
        "url.path": "/hooks/:token",
        "http.response.status_code": 500,
      },
    });
    const records = capturedLogger.records();
    expect(records.find((record) => record.msg === "http.request")).toMatchObject({
      level: "error",
      method: "POST",
      path: "/hooks/:token",
      status: 500,
      trace_id: TRACE_ID,
      span_id: trace.spanId,
      traceparent: trace.responseHeaders.traceparent,
    });
    expect(JSON.stringify(records)).not.toContain("secret-token-123");
    expect(JSON.stringify(records)).not.toContain("boom");
  });

  it("applies headers to immutable responses by copying them", () => {
    const original = Response.redirect("http://example.test/dashboard", 302);
    const updated = applyTraceHeaders(original, {
      traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
      "x-trace-id": TRACE_ID,
      "x-span-id": SPAN_ID,
    });
    expect(updated).not.toBe(original);
    expect(updated.status).toBe(302);
    expect(updated.headers.get("location")).toBe("http://example.test/dashboard");
    expect(updated.headers.get("traceparent")).toBe(
      `00-${TRACE_ID}-${SPAN_ID}-01`,
    );
    expect(updated.headers.get("x-trace-id")).toBe(TRACE_ID);
  });
});

describe("API request tracing", () => {
  it("propagates incoming trace ids, tracestate, logs, and spans on /healthz", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => {
        emitted.push(record);
        createSpanLogEmitter(captured.logger)(record);
      },
    });
    const app = createApp({
      logger: captured.logger,
      telemetry,
    });
    const response = await app.request("/healthz", {
      headers: {
        traceparent: `00-${TRACE_ID}-${PARENT_ID}-01`,
        tracestate: "vendor=abc",
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    const responseTraceparent = response.headers.get("traceparent");
    expect(responseTraceparent).toBe(
      `00-${TRACE_ID}-${response.headers.get("x-span-id")}-01`,
    );
    expect(response.headers.get("x-trace-id")).toBe(TRACE_ID);
    expect(response.headers.get("x-span-id")).toMatch(/^[0-9a-f]{16}$/);
    expect(response.headers.get("x-span-id")).not.toBe(PARENT_ID);
    expect(response.headers.get("tracestate")).toBe("vendor=abc");

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      traceId: TRACE_ID,
      parentSpanId: PARENT_ID,
      name: "GET /healthz",
      kind: "server",
      status: { code: "unset" },
    });
    const records = captured.records();
    const requestLog = records.find((record) => record.msg === "http.request");
    expect(requestLog).toMatchObject({
      level: "info",
      method: "GET",
      path: "/healthz",
      status: 200,
      trace_id: TRACE_ID,
      span_id: response.headers.get("x-span-id"),
      traceparent: responseTraceparent,
    });
    expect(typeof requestLog?.duration_ms).toBe("number");
    const spanLog = records.find((record) => record.msg === "span");
    expect(spanLog).toMatchObject({
      trace_id: TRACE_ID,
      span_id: response.headers.get("x-span-id"),
      parent_span_id: PARENT_ID,
      traceparent: responseTraceparent,
      trace_flags: "01",
      name: "GET /healthz",
      kind: "server",
      status: "unset",
      status_code: 0,
      attributes: {
        "http.request.method": "GET",
        "url.path": "/healthz",
        "http.response.status_code": 200,
      },
    });
    expect(emitted[0]?.startTimeUnixNano).toMatch(/^\d+$/);
    expect(emitted[0]?.endTimeUnixNano).toMatch(/^\d+$/);
  });

  it("starts a fresh valid trace for invalid traceparent and drops tracestate", async () => {
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const app = createApp({ telemetry });
    const invalidTraceparent = await app.request("/healthz", {
      headers: {
        traceparent: "not-a-traceparent",
        tracestate: "vendor=abc",
      },
    });
    expect(invalidTraceparent.status).toBe(200);
    const traceId = invalidTraceparent.headers.get("x-trace-id") ?? "";
    const spanId = invalidTraceparent.headers.get("x-span-id") ?? "";
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(traceId).not.toBe("0".repeat(32));
    expect(spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(spanId).not.toBe("0".repeat(16));
    expect(invalidTraceparent.headers.get("traceparent")).toBe(
      `00-${traceId}-${spanId}-01`,
    );
    expect(invalidTraceparent.headers.get("tracestate")).toBeNull();
    expect(emitted[0]?.tracestate).toBeUndefined();

    const missingTraceparent = await app.request("/healthz", {
      headers: { tracestate: "vendor=abc" },
    });
    expect(missingTraceparent.status).toBe(200);
    expect(missingTraceparent.headers.get("tracestate")).toBeNull();
    expect(emitted[1]?.tracestate).toBeUndefined();

    const second = await app.request("/healthz");
    expect(second.headers.get("x-trace-id")).not.toBe(traceId);
  });

  it("preserves incoming trace flags on the server span", async () => {
    const telemetry = createTelemetry({ env: {}, serviceName: "api" });
    const app = createApp({ telemetry });
    const response = await app.request("/healthz", {
      headers: { traceparent: `00-${TRACE_ID}-${PARENT_ID}-00` },
    });
    expect(response.headers.get("traceparent")).toMatch(
      new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-00$`),
    );
  });

  it("keeps /metrics output and counters unchanged while adding trace headers", async () => {
    const telemetry = createTelemetry({ env: {}, serviceName: "api" });
    const app = createApp({ telemetry });
    const response = await app.request("/metrics", {
      headers: { traceparent: `00-${TRACE_ID}-${PARENT_ID}-01` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(PROMETHEUS_CONTENT_TYPE);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-trace-id")).toBe(TRACE_ID);
    expect(response.headers.get("traceparent")).toMatch(
      new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-01$`),
    );
    const body = await response.text();
    expect(body).toContain(
      "# HELP kintsugi_http_requests_total Total HTTP requests received by the Kintsugi API.",
    );
    expect(body).toContain('kintsugi_http_requests_total{method="GET"} 1');
    expect(body).not.toContain('"error"');
  });

  it("masks webhook tokens in request logs and spans", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const capture: WebhookCaptureService = {
      maxPayloadBytes: 1024,
      capture: async () => ({ status: "unauthorized" }),
    };
    const app = createApp({
      capture,
      logger: captured.logger,
      telemetry,
    });
    const response = await app.request("/hooks/secret-token-123?x=1", {
      method: "POST",
    });
    expect(response.status).toBe(401);
    expect(emitted[0]?.name).toBe("POST /hooks/:token");
    expect(emitted[0]?.attributes["url.path"]).toBe("/hooks/:token");
    const serialized = JSON.stringify(captured.records());
    expect(serialized).toContain("/hooks/:token");
    expect(serialized).not.toContain("secret-token-123");
  });

  const ARTIFACT_TENANT = "11111111-1111-4111-8111-111111111111";
  const ARTIFACT_TOKEN = "artifact-token";

  function artifactAuth(): AuthService {
    const context: AuthContext = {
      tenantId: ARTIFACT_TENANT,
      userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      role: "owner",
    };
    return {
      login: async () => null,
      verifySession: async (token) =>
        token === ARTIFACT_TOKEN ? context : null,
      logout: async () => undefined,
    };
  }

  function artifactReader(stream: Readable, size: number): ArtifactReader {
    const key = `tenant/${ARTIFACT_TENANT}/artifact-1`;
    const opened: OpenArtifact = {
      id: "artifact-1",
      key,
      objectKey: key,
      tenantId: ARTIFACT_TENANT,
      size,
      contentType: "application/octet-stream",
      createdAt: "2026-03-10T09:10:00.000Z",
      stream: stream as unknown as OpenArtifact["stream"],
    };
    return { open: () => opened };
  }

  it("holds the artifact span and request log until the streamed body completes", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    let clock = 1_000_000;
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      now: () => clock,
      onSpan: (record) => emitted.push(record),
    });
    const gate = deferred();
    const firstChunk = Buffer.from("first-chunk-");
    const lastChunk = Buffer.from("second-chunk");
    const source = Readable.from(
      (async function* () {
        yield firstChunk;
        await gate.promise;
        yield lastChunk;
      })(),
    );
    const reader = artifactReader(
      source,
      firstChunk.length + lastChunk.length,
    );
    const app = createApp({
      auth: artifactAuth(),
      artifacts: reader as unknown as ArtifactStore,
      logger: captured.logger,
      telemetry,
    });
    const response = await app.request("/api/artifacts/artifact-1", {
      headers: { cookie: `kintsugi_session=${ARTIFACT_TOKEN}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(
      "application/octet-stream",
    );
    expect(response.headers.get("content-length")).toBe(
      String(firstChunk.length + lastChunk.length),
    );
    expect(response.headers.get("x-trace-id")).toMatch(/^[0-9a-f]{32}$/);
    const body = response.body!.getReader();
    const first = await body.read();
    expect(Buffer.from(first.value ?? []).toString("utf8")).toBe(
      "first-chunk-",
    );
    expect(emitted).toHaveLength(0);
    expect(
      captured.records().filter((record) => record.msg === "http.request"),
    ).toHaveLength(0);

    clock = 1_000_500;
    gate.resolve();
    const chunks = [Buffer.from(first.value ?? [])];
    for (;;) {
      const next = await body.read();
      if (next.done) break;
      chunks.push(Buffer.from(next.value));
    }
    expect(Buffer.concat(chunks).toString("utf8")).toBe(
      "first-chunk-second-chunk",
    );
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      name: "GET /api/artifacts/artifact-1",
      kind: "server",
      status: { code: "unset" },
      attributes: { "http.response.status_code": 200 },
    });
    expect(emitted[0]?.startTimeUnixNano).toBe("1000000000000");
    expect(emitted[0]?.endTimeUnixNano).toBe("1000500000000");
    const requestLogs = captured
      .records()
      .filter((record) => record.msg === "http.request");
    expect(requestLogs).toHaveLength(1);
    expect(requestLogs[0]).toMatchObject({
      level: "info",
      method: "GET",
      path: "/api/artifacts/artifact-1",
      status: 200,
    });
  });

  it("completes the artifact span once when the client cancels mid-stream", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const source = new Readable({ read() {} });
    source.push(Buffer.from("partial"));
    const app = createApp({
      auth: artifactAuth(),
      artifacts: artifactReader(source, 1024) as unknown as ArtifactStore,
      logger: captured.logger,
      telemetry,
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      const response = await app.request("/api/artifacts/artifact-1", {
        headers: { cookie: `kintsugi_session=${ARTIFACT_TOKEN}` },
      });
      expect(response.status).toBe(200);
      const body = response.body!.getReader();
      const first = await body.read();
      expect(Buffer.from(first.value ?? []).toString("utf8")).toBe("partial");
      expect(emitted).toHaveLength(0);
      await body.cancel("client aborted");
      await Promise.resolve();
      expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject({
        name: "GET /api/artifacts/artifact-1",
        status: { code: "unset" },
        attributes: { "http.response.status_code": 200 },
      });
      expect(
        captured.records().filter((record) => record.msg === "http.request"),
      ).toHaveLength(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("marks a failed streamed body as a span error without changing its status", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const trace = startHttpTrace(
      telemetry,
      { method: "GET", path: "/api/artifacts/broken", headers: {} },
      captured.logger,
    );
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("partial"));
        controller.error(new Error("stream failed"));
      },
    });
    const response = await trace.run(
      () => new Response(broken, { status: 206, headers: { "x-test": "1" } }),
      (result) => result.status,
      { holdUntilBodyComplete: () => true },
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("x-test")).toBe("1");
    await expect(response.text()).rejects.toThrow();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      status: { code: "error", message: "response_body_failed" },
      attributes: { "http.response.status_code": 206 },
    });
    const requestLogs = captured
      .records()
      .filter((record) => record.msg === "http.request");
    expect(requestLogs).toHaveLength(1);
    expect(requestLogs[0]).toMatchObject({ level: "info", status: 206 });
  });
});

describe("unified fallback and worker spans", () => {
  const v2 = {
    fetch: (request: Request) =>
      Promise.resolve(
        new Response(JSON.stringify({ from: "v2", path: new URL(request.url).pathname }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      ),
  };
  const legacy = {
    fetch: (request: Request) =>
      Promise.resolve(
        new Response(`legacy:${new URL(request.url).pathname}`, {
          status: 202,
          headers: { "content-type": "text/html", "x-handler": "legacy" },
        }),
      ),
  };

  it("traces fallback responses while preserving status, headers, body, and v2 no-double-trace", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const dispatcher = createUnifiedDispatcher(v2, legacy, {
      telemetry,
      logger: captured.logger,
    });
    const response = await dispatcher.fetch(
      new Request("http://localhost/dashboard?tab=1", {
        headers: { traceparent: `00-${TRACE_ID}-${PARENT_ID}-01` },
      }),
    );
    expect(response.status).toBe(202);
    expect(response.headers.get("x-handler")).toBe("legacy");
    expect(response.headers.get("x-trace-id")).toBe(TRACE_ID);
    expect(response.headers.get("x-span-id")).toMatch(/^[0-9a-f]{16}$/);
    expect(await response.text()).toBe("legacy:/dashboard");
    expect(emitted[0]).toMatchObject({
      traceId: TRACE_ID,
      parentSpanId: PARENT_ID,
      name: "GET /dashboard",
      kind: "server",
      attributes: { "url.path": "/dashboard" },
    });
    expect(emitted).toHaveLength(1);

    const v2Response = await dispatcher.fetch(
      new Request("http://localhost/healthz"),
    );
    expect(v2Response.status).toBe(201);
    expect(emitted).toHaveLength(1);
  });

  it("marks fallback spans as errors when the fallback throws", async () => {
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const dispatcher = createUnifiedDispatcher(
      v2,
      {
        fetch: () => Promise.reject(new Error("legacy failure")),
      },
      { telemetry },
    );
    await expect(
      dispatcher.fetch(new Request("http://localhost/dashboard")),
    ).rejects.toThrow("legacy failure");
    expect(emitted[0]).toMatchObject({
      name: "GET /dashboard",
      status: { code: "error" },
    });
  });

  it("wraps worker consumers in consumer spans with messaging attributes and errors", async () => {
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "worker",
      onSpan: (record) => emitted.push(record),
    });
    let seenContext: ReturnType<typeof currentSpanContext>;
    const baseConsumer: Consumer = {
      queue: "capture",
      options: { includeMetadata: true },
      handler: async (jobs: MetadataJob[]) => {
        seenContext = currentSpanContext();
        return { handled: jobs.length };
      },
    };
    const traced = traceConsumers([baseConsumer], telemetry);
    expect(traced).toHaveLength(1);
    expect(traced[0]?.queue).toBe("capture");
    const result = await traced[0]!.handler([
      { id: "job-1" } as MetadataJob,
      { id: "job-2" } as MetadataJob,
    ]);
    expect(result).toEqual({ handled: 2 });
    expect(seenContext?.traceId).toBe(emitted[0]?.traceId);
    expect(seenContext?.spanId).toBe(emitted[0]?.spanId);
    expect(emitted[0]).toMatchObject({
      name: "process capture",
      kind: "consumer",
      attributes: {
        "messaging.system": "pg-boss",
        "messaging.destination.name": "capture",
        "messaging.batch.message_count": 2,
      },
      status: { code: "unset" },
    });

    const failing = traceConsumers(
      [
        {
          queue: "replay",
          options: { includeMetadata: true },
          handler: async () => {
            throw new Error("job failed");
          },
        },
      ],
      telemetry,
    );
    await expect(failing[0]!.handler([])).rejects.toThrow("job failed");
    expect(emitted[1]).toMatchObject({
      name: "process replay",
      kind: "consumer",
      status: { code: "error", message: "handler_failed" },
      attributes: {
        "messaging.system": "pg-boss",
        "messaging.destination.name": "replay",
        "messaging.batch.message_count": 0,
      },
    });
  });

  it("creates telemetry on the unified runtime fallback with no env export", async () => {
    const telemetry = createTelemetry({ env: {}, serviceName: "api" });
    const dispatcher = createUnifiedDispatcher(v2, legacy, { telemetry });
    const response = await dispatcher.fetch(
      new Request("http://localhost/"),
    );
    expect(response.headers.get("traceparent")).toMatch(
      /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/,
    );
  });
});
