import { describe, expect, it } from "vitest";
import {
  formatTraceparent,
  isValidSpanId,
  isValidTraceId,
  normalizeTracestate,
  parseTraceparent,
  TRACEPARENT_HEADER,
  TRACESTATE_HEADER,
} from "@kintsugi/shared";
import {
  createLogger,
  formatLogLine,
} from "../apps/server/src/logging/index.js";
import { N8nClient } from "../apps/server/src/n8n/client.js";
import { runWithSpanContext } from "../apps/server/src/tracing/context.js";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const PARENT_ID = "00f067aa0ba902b7";
const SPAN_ID = "b7ad6b7169203331";

function captureLogger() {
  const out: string[] = [];
  const err: string[] = [];
  const logger = createLogger({
    service: "api",
    sinks: {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
    now: () => new Date("2026-03-10T09:10:00.000Z"),
  });
  return { logger, out, err };
}

describe("W3C trace context contract", () => {
  it("exposes the canonical header names", () => {
    expect(TRACEPARENT_HEADER).toBe("traceparent");
    expect(TRACESTATE_HEADER).toBe("tracestate");
  });

  it("parses valid version 00 and future-version traceparent values", () => {
    expect(parseTraceparent(`00-${TRACE_ID}-${PARENT_ID}-01`)).toEqual({
      version: "00",
      traceId: TRACE_ID,
      parentId: PARENT_ID,
      traceFlags: "01",
    });
    expect(parseTraceparent(` 00-${TRACE_ID}-${PARENT_ID}-00 `)).toEqual({
      version: "00",
      traceId: TRACE_ID,
      parentId: PARENT_ID,
      traceFlags: "00",
    });
    expect(parseTraceparent(`01-${TRACE_ID}-${PARENT_ID}-01`)).toMatchObject({
      version: "01",
      traceId: TRACE_ID,
      parentId: PARENT_ID,
      traceFlags: "01",
    });
    expect(
      parseTraceparent(`01-${TRACE_ID}-${PARENT_ID}-01-extra`),
    ).toMatchObject({ version: "01", traceId: TRACE_ID });
  });

  it("rejects malformed, uppercase, all-zero, and version ff values", () => {
    const invalid = [
      undefined,
      null,
      "",
      "   ",
      `00-${TRACE_ID}-${PARENT_ID}`,
      `00-${TRACE_ID}-${PARENT_ID}-01-extra`,
      `ff-${TRACE_ID}-${PARENT_ID}-01`,
      `00-${TRACE_ID.toUpperCase()}-${PARENT_ID}-01`,
      `00-${TRACE_ID}-${PARENT_ID.toUpperCase()}-01`,
      `00-${TRACE_ID}-${PARENT_ID}-0A`,
      `00-${TRACE_ID}-${PARENT_ID}-1`,
      `0-${TRACE_ID}-${PARENT_ID}-01`,
      `00-${"0".repeat(32)}-${PARENT_ID}-01`,
      `00-${TRACE_ID}-${"0".repeat(16)}-01`,
      `00-${TRACE_ID.slice(0, 31)}-${PARENT_ID}-01`,
      `00-${TRACE_ID}-${PARENT_ID.slice(0, 15)}-01`,
      `00-${TRACE_ID}-${PARENT_ID}-01-with space`,
    ];
    for (const value of invalid) {
      expect(parseTraceparent(value), String(value)).toBeUndefined();
    }
  });

  it("validates trace and span ids and formats lowercase version 00 headers", () => {
    expect(isValidTraceId(TRACE_ID)).toBe(true);
    expect(isValidTraceId("0".repeat(32))).toBe(false);
    expect(isValidTraceId(TRACE_ID.toUpperCase())).toBe(false);
    expect(isValidSpanId(SPAN_ID)).toBe(true);
    expect(isValidSpanId("0".repeat(16))).toBe(false);
    expect(isValidSpanId("xyz")).toBe(false);

    expect(
      formatTraceparent({ traceId: TRACE_ID, spanId: SPAN_ID }),
    ).toBe(`00-${TRACE_ID}-${SPAN_ID}-01`);
    expect(
      formatTraceparent({
        traceId: TRACE_ID,
        spanId: SPAN_ID,
        traceFlags: "00",
      }),
    ).toBe(`00-${TRACE_ID}-${SPAN_ID}-00`);
    expect(() =>
      formatTraceparent({ traceId: "0".repeat(32), spanId: SPAN_ID }),
    ).toThrow();
    expect(() =>
      formatTraceparent({ traceId: TRACE_ID, spanId: "bad" }),
    ).toThrow();
  });

  it("normalizes tracestate safely", () => {
    expect(normalizeTracestate(" vendor=abc,other=1 ")).toBe(
      "vendor=abc,other=1",
    );
    expect(normalizeTracestate("")).toBeUndefined();
    expect(normalizeTracestate("   ")).toBeUndefined();
    expect(normalizeTracestate(undefined)).toBeUndefined();
    expect(normalizeTracestate("a=1\nb=2")).toBeUndefined();
    expect(normalizeTracestate("a=1\u0000b=2")).toBeUndefined();
    expect(normalizeTracestate("x".repeat(513))).toBeUndefined();
  });
});

describe("logger trace correlation", () => {
  it("keeps output byte-for-byte unchanged outside an active span", () => {
    const now = () => new Date("2026-03-10T09:10:00.000Z");
    expect(
      formatLogLine("info", "api", "listening", { port: 8080 }, now),
    ).toBe(
      '{"ts":"2026-03-10T09:10:00.000Z","level":"info","msg":"listening","service":"api","port":8080}',
    );
    const captured = captureLogger();
    captured.logger.info("listening", { port: 8080 });
    expect(captured.out[0]).not.toContain("trace_id");
    expect(captured.out[0]).not.toContain("span_id");
  });

  it("adds explicit trace context even without an active span", () => {
    const line = formatLogLine(
      "warn",
      "api",
      "slow",
      { duration_ms: 12 },
      () => new Date("2026-03-10T09:10:00.000Z"),
      { traceId: TRACE_ID, spanId: SPAN_ID },
    );
    expect(JSON.parse(line)).toMatchObject({
      msg: "slow",
      duration_ms: 12,
      trace_id: TRACE_ID,
      span_id: SPAN_ID,
    });
  });

  it("injects active trace_id/span_id and prevents caller spoofing", () => {
    const captured = captureLogger();
    runWithSpanContext(
      {
        traceId: TRACE_ID,
        spanId: SPAN_ID,
        traceFlags: "01",
        name: "GET /healthz",
      },
      () => {
        captured.logger.info("inside", {
          trace_id: "spoofed",
          span_id: "spoofed",
          safe: true,
        });
      },
    );
    const [record] = captured.out.map(
      (line) => JSON.parse(line) as Record<string, unknown>,
    );
    expect(record).toMatchObject({
      msg: "inside",
      safe: true,
      trace_id: TRACE_ID,
      span_id: SPAN_ID,
    });
  });
});

describe("n8n outbound trace propagation", () => {
  async function requestHeadersInside(active: boolean): Promise<Record<string, string>> {
    let sentHeaders: Record<string, string> = {};
    const client = new N8nClient({
      baseUrl: "http://n8n.invalid",
      apiKey: "n8n-secret-key",
      fetchFn: (async (_url: string | URL | Request, init?: RequestInit) => {
        sentHeaders = { ...(init?.headers as Record<string, string>) };
        return new Response(JSON.stringify({ id: "wf-1" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    const run = () => client.getWorkflow("wf-1");
    if (!active) {
      await run();
    } else {
      await runWithSpanContext(
        {
          traceId: TRACE_ID,
          spanId: SPAN_ID,
          traceFlags: "01",
          tracestate: "vendor=abc",
        },
        run,
      );
    }
    return sentHeaders;
  }

  it("sends traceparent/tracestate without disturbing auth and content headers", async () => {
    const inside = await requestHeadersInside(true);
    expect(inside).toMatchObject({
      Accept: "application/json",
      "X-N8N-API-KEY": "n8n-secret-key",
      traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
      tracestate: "vendor=abc",
    });
  });

  it("sends no trace headers outside an active span", async () => {
    const outside = await requestHeadersInside(false);
    expect(outside["traceparent"]).toBeUndefined();
    expect(outside["tracestate"]).toBeUndefined();
    expect(outside["X-N8N-API-KEY"]).toBe("n8n-secret-key");
  });
});
