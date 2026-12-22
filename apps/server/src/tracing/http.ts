/**
 * Framework-neutral HTTP server tracing (issue #423): parses incoming W3C
 * trace context, builds response trace headers, runs a handler inside a
 * server span, and emits one structured request log line with trace ids.
 */
import {
  formatTraceparent,
  normalizeTracestate,
  parseTraceparent,
  TRACEPARENT_HEADER,
  TRACESTATE_HEADER,
} from "@kintsugi/shared";
import type { Logger } from "../logging/logger.js";
import { runWithSpanContext } from "./context.js";
import type { SpanHandle, Telemetry } from "./telemetry.js";

export type HttpHeaderSource =
  | Headers
  | Record<string, string | string[] | undefined>;

export interface HttpTraceRequest {
  method: string;
  path: string;
  headers: HttpHeaderSource;
}

export interface HttpTrace {
  readonly span: SpanHandle;
  readonly traceId: string;
  readonly spanId: string;
  readonly traceparent: string;
  readonly responseHeaders: Record<string, string>;
  run<T>(
    handler: () => T | Promise<T>,
    statusOf?: (result: T) => number | undefined | Promise<number | undefined>,
  ): Promise<T>;
}

export function readTraceHeader(
  headers: HttpHeaderSource,
  name: string,
): string | undefined {
  if (typeof (headers as Headers).get === "function") {
    const value = (headers as Headers).get(name);
    return value === null ? undefined : value;
  }
  const record = headers as Record<string, string | string[] | undefined>;
  const direct = record[name] ?? record[name.toLowerCase()];
  if (Array.isArray(direct)) return direct[0];
  return typeof direct === "string" ? direct : undefined;
}

/** Mask webhook tokens and strip query strings/control characters. */
export function spanPath(rawPath: string): string {
  if (typeof rawPath !== "string") return "/";
  let path = rawPath.split("?")[0]?.split("#")[0] ?? "/";
  path = path.replace(/[\u0000-\u001f\u007f]/g, "");
  if (path === "") path = "/";
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/^\/hooks\/[^/]+/, "/hooks/:token");
  return path.length > 512 ? path.slice(0, 512) : path;
}

export function startHttpTrace(
  telemetry: Telemetry,
  request: HttpTraceRequest,
  logger?: Logger,
): HttpTrace {
  const method =
    typeof request.method === "string" && request.method.trim() !== ""
      ? request.method.trim().toUpperCase()
      : "GET";
  const path = spanPath(request.path);
  const incomingTraceparent = readTraceHeader(
    request.headers,
    TRACEPARENT_HEADER,
  );
  const parsed = parseTraceparent(incomingTraceparent);
  // W3C Trace Context: tracestate is only meaningful alongside a valid traceparent.
  const incomingTracestate = parsed
    ? normalizeTracestate(readTraceHeader(request.headers, TRACESTATE_HEADER))
    : undefined;
  const span = telemetry.startSpan({
    name: `${method} ${path}`,
    kind: "server",
    parent: parsed
      ? {
          traceId: parsed.traceId,
          spanId: parsed.parentId,
          traceFlags: parsed.traceFlags,
          ...(incomingTracestate !== undefined
            ? { tracestate: incomingTracestate }
            : {}),
        }
      : null,
    attributes: {
      "http.request.method": method,
      "url.path": path,
    },
  });
  const { traceId, spanId, traceFlags } = span.context;
  const traceparent = formatTraceparent({ traceId, spanId, traceFlags });
  const responseHeaders: Record<string, string> = {
    [TRACEPARENT_HEADER]: traceparent,
    "x-trace-id": traceId,
    "x-span-id": spanId,
  };
  if (incomingTracestate !== undefined) {
    responseHeaders[TRACESTATE_HEADER] = incomingTracestate;
  }

  return {
    span,
    traceId,
    spanId,
    traceparent,
    responseHeaders,
    async run<T>(
      handler: () => T | Promise<T>,
      statusOf?: (result: T) => number | undefined | Promise<number | undefined>,
    ): Promise<T> {
      const startedAt = Date.now();
      return runWithSpanContext(span.context, async () => {
        let status = 500;
        let failed = false;
        try {
          const result = await handler();
          const resolved = statusOf ? await statusOf(result) : undefined;
          status =
            typeof resolved === "number" && Number.isFinite(resolved)
              ? resolved
              : 200;
          return result;
        } catch (error) {
          failed = true;
          status = 500;
          throw error;
        } finally {
          const durationMs = Math.max(0, Date.now() - startedAt);
          span.setAttribute("http.response.status_code", status);
          if (failed || status >= 500) {
            span.setStatus("error", failed ? "request_failed" : undefined);
          } else {
            span.setStatus("unset");
          }
          if (logger !== undefined) {
            const fields: Record<string, unknown> = {
              method,
              path,
              status,
              duration_ms: durationMs,
              trace_id: traceId,
              span_id: spanId,
              traceparent,
            };
            if (status >= 500) logger.error("http.request", fields);
            else logger.info("http.request", fields);
          }
          span.end();
        }
      });
    },
  };
}

/** Attach response trace headers, copying the Response if headers are immutable. */
export function applyTraceHeaders(
  response: Response,
  headers: Record<string, string>,
): Response {
  let immutable = false;
  try {
    for (const [name, value] of Object.entries(headers)) {
      response.headers.set(name, value);
    }
  } catch {
    immutable = true;
  }
  if (!immutable) return response;
  const merged = new Headers(response.headers);
  for (const [name, value] of Object.entries(headers)) {
    merged.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  });
}
