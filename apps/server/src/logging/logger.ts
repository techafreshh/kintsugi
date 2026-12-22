/**
 * Framework-free structured logger (issue #116): one JSON object per stdout or
 * stderr line with required `ts`, `level`, `msg`, and `service` fields. Extra
 * fields are normalized safely and can never overwrite the required keys or
 * leak through `Error` serialization quirks. Active trace spans (issue #423)
 * add `trace_id`/`span_id` correlation fields.
 */
import { currentSpanContext } from "../tracing/context.js";

export type LogLevel = "info" | "warn" | "error";

export type LogFields = Record<string, unknown>;

export interface LoggerSinks {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface LoggerOptions {
  service: string;
  sinks?: Partial<LoggerSinks>;
  now?: () => Date;
}

export interface Logger {
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
}

export interface LogTraceContext {
  traceId?: string;
  spanId?: string;
}

const RESERVED_KEYS = new Set(["ts", "level", "msg", "service", "__proto__", "constructor", "prototype"]);

function normalizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null) return null;
  if (value === undefined) return undefined;
  const kind = typeof value;
  if (kind === "string" || kind === "boolean") return value;
  if (kind === "number") {
    return Number.isFinite(value as number) ? value : String(value);
  }
  if (kind === "bigint") return (value as bigint).toString();
  if (kind === "function" || kind === "symbol") return String(value);
  if (kind !== "object") return String(value);
  if (value instanceof Error) {
    const error: Record<string, unknown> = {
      name: value.name,
      message: value.message,
    };
    if (typeof value.stack === "string") error.stack = value.stack;
    return error;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  }
  const object = value as object;
  if (seen.has(object)) return "[Circular]";
  seen.add(object);
  try {
    if (Array.isArray(value)) {
      return value.map((entry) => {
        const normalized = normalizeValue(entry, seen);
        return normalized === undefined ? null : normalized;
      });
    }
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) continue;
      const normalized = normalizeValue(entry, seen);
      if (normalized !== undefined) result[key] = normalized;
    }
    return result;
  } finally {
    seen.delete(object);
  }
}

function defaultSinks(): LoggerSinks {
  return {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  };
}

/** Serialize one log record to a single-line JSON string. */
export function formatLogLine(
  level: LogLevel,
  service: string,
  msg: string,
  fields: LogFields | undefined,
  now: () => Date,
  traceContext?: LogTraceContext,
): string {
  const base = {
    ts: now().toISOString(),
    level,
    msg,
    service,
  };
  const record: Record<string, unknown> = { ...base };
  if (fields !== undefined) {
    let entries: Array<[string, unknown]> = [];
    try {
      entries = Object.entries(fields);
    } catch {
      record.fields_error = "unserializable";
    }
    for (const [key, value] of entries) {
      if (RESERVED_KEYS.has(key) || value === undefined) continue;
      try {
        const normalized = normalizeValue(value, new WeakSet());
        if (normalized !== undefined) record[key] = normalized;
      } catch {
        record[key] = "[unserializable]";
      }
    }
  }
  if (traceContext !== undefined) {
    if (typeof traceContext.traceId === "string" && traceContext.traceId !== "") {
      record.trace_id = traceContext.traceId;
    }
    if (typeof traceContext.spanId === "string" && traceContext.spanId !== "") {
      record.span_id = traceContext.spanId;
    }
  }
  try {
    return JSON.stringify(record);
  } catch {
    return JSON.stringify({ ...base, fields_error: "unserializable" });
  }
}

export function createLogger(options: LoggerOptions): Logger {
  const service = options.service.trim() === "" ? "kintsugi" : options.service.trim();
  const now = options.now ?? (() => new Date());
  const defaults = defaultSinks();
  const sinks: LoggerSinks = {
    out: options.sinks?.out ?? defaults.out,
    err: options.sinks?.err ?? defaults.err,
  };
  const emit = (level: LogLevel, msg: string, fields?: LogFields): void => {
    const line = formatLogLine(
      level,
      service,
      msg,
      fields,
      now,
      currentSpanContext(),
    );
    if (level === "error") sinks.err(line);
    else sinks.out(line);
  };
  return {
    info: (msg, fields) => emit("info", msg, fields),
    warn: (msg, fields) => emit("warn", msg, fields),
    error: (msg, fields) => emit("error", msg, fields),
  };
}
