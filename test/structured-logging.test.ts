import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createLogger, formatLogLine } from "../apps/server/src/logging/index.js";

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    sinks: {
      out: (line: string) => out.push(line),
      err: (line: string) => err.push(line),
    },
  };
}

const fixedNow = () => new Date("2026-03-10T09:10:00.000Z");

function parsed(lines: string[]): Array<Record<string, unknown>> {
  return lines.map((line) => {
    expect(line).not.toContain("\n");
    return JSON.parse(line) as Record<string, unknown>;
  });
}

describe("structured logger", () => {
  it("emits one valid JSON line per call with ts, level, msg, and service", () => {
    const captured = capture();
    const logger = createLogger({ service: "api", sinks: captured.sinks, now: fixedNow });

    logger.info("listening", { port: 8080 });
    logger.warn("slow query", { duration_ms: 1200 });
    logger.error("queue error", { error: "connection refused" });

    expect(captured.out).toHaveLength(2);
    expect(captured.err).toHaveLength(1);
    const [info, warn] = parsed(captured.out) as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    const [error] = parsed(captured.err) as [Record<string, unknown>];
    expect(info).toEqual({
      ts: "2026-03-10T09:10:00.000Z",
      level: "info",
      msg: "listening",
      service: "api",
      port: 8080,
    });
    expect(warn).toMatchObject({ level: "warn", msg: "slow query", service: "api", duration_ms: 1200 });
    expect(error).toMatchObject({
      level: "error",
      msg: "queue error",
      service: "api",
      error: "connection refused",
    });
  });

  it("normalizes errors, bigints, circular objects, undefined, and non-finite numbers", () => {
    const captured = capture();
    const logger = createLogger({ service: "worker", sinks: captured.sinks, now: fixedNow });
    const circular: Record<string, unknown> = { name: "loop" };
    circular.self = circular;

    logger.info("fields", {
      error: new Error("boom"),
      big: 123n,
      circular,
      absent: undefined,
      infinity: Number.POSITIVE_INFINITY,
    });

    const [record] = parsed(captured.out) as [Record<string, unknown>];
    expect(record.error).toMatchObject({ name: "Error", message: "boom" });
    expect(typeof (record.error as { stack?: unknown }).stack).toBe("string");
    expect(record.big).toBe("123");
    expect(record.circular).toEqual({ name: "loop", self: "[Circular]" });
    expect(record.infinity).toBe("Infinity");
    expect("absent" in record).toBe(false);
  });

  it("never lets extra fields overwrite required keys", () => {
    const captured = capture();
    const logger = createLogger({ service: "api", sinks: captured.sinks, now: fixedNow });
    logger.info("original", {
      level: "debug",
      msg: "spoofed",
      service: "other",
      ts: "not-a-date",
      safe: true,
    });
    const [record] = parsed(captured.out) as [Record<string, unknown>];
    expect(record.level).toBe("info");
    expect(record.msg).toBe("original");
    expect(record.service).toBe("api");
    expect(record.ts).toBe("2026-03-10T09:10:00.000Z");
    expect(record.safe).toBe(true);
  });

  it("keeps the line valid JSON when a field getter throws", () => {
    const fields: Record<string, unknown> = {};
    Object.defineProperty(fields, "bad", {
      enumerable: true,
      get: () => {
        throw new Error("no");
      },
    });
    const line = formatLogLine("info", "api", "still valid", fields, fixedNow);
    const record = JSON.parse(line) as Record<string, unknown>;
    expect(record).toMatchObject({
      ts: "2026-03-10T09:10:00.000Z",
      level: "info",
      msg: "still valid",
      service: "api",
      fields_error: "unserializable",
    });
  });

  it("uses a safe fallback service name for blank input", () => {
    const captured = capture();
    createLogger({ service: "  ", sinks: captured.sinks, now: fixedNow }).info("hi");
    const [record] = parsed(captured.out) as [Record<string, unknown>];
    expect(record.service).toBe("kintsugi");
  });
});

describe("entrypoint logging wiring", () => {
  it("routes all API and worker logs through the JSON logger with no console calls", () => {
    for (const file of ["apps/server/src/main.ts", "apps/server/src/worker/main.ts"]) {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} must not call console.*`).not.toMatch(/console\./);
      expect(source).toContain("createLogger");
      expect(source).toContain("logging/index.js");
    }
  });

  it("keeps the worker readiness text inside a structured log message", () => {
    const worker = readFileSync("apps/server/src/worker/main.ts", "utf8");
    expect(worker).toContain("kintsugi worker ready");
    expect(worker).toContain("kintsugi worker stopping");
  });

  it("installs graceful SIGINT/SIGTERM handlers in the API entrypoint", () => {
    const api = readFileSync("apps/server/src/main.ts", "utf8");
    const shutdown = readFileSync("apps/server/src/shutdown.ts", "utf8");
    expect(api).toContain("installShutdownHandlers");
    expect(api).toContain("./shutdown.js");
    expect(shutdown).toContain('host.on("SIGINT"');
    expect(shutdown).toContain('host.on("SIGTERM"');
  });

  it("routes API shutdown failures through the structured logger", () => {
    const api = readFileSync("apps/server/src/main.ts", "utf8");
    expect(api).toMatch(
      /installShutdownHandlers\([\s\S]*?onError:\s*\(error\)\s*=>\s*\{[\s\S]*?logger\.error\(/,
    );
  });
});
