/**
 * Dependency-free OpenTelemetry-compatible span lifecycle (issue #423):
 * generates W3C ids, inherits parent/ambient contexts, normalizes attributes,
 * emits completed span records, exports OTLP/HTTP JSON best-effort, and
 * drains in-flight exports on flush.
 */
import { randomBytes } from "node:crypto";
import { isValidSpanId, isValidTraceId, normalizeTracestate } from "@kintsugi/shared";
import { loadTracingConfig, type TracingConfig } from "./config.js";
import {
  currentSpanContext,
  runWithSpanContext,
  type ActiveSpanContext,
} from "./context.js";
import {
  toOtlpTraceRequest,
  type SpanAttributeValue,
  type SpanKind,
  type SpanRecord,
  type SpanStatus,
} from "./otlp.js";

export const MAX_SPAN_ATTRIBUTES = 64;
export const MAX_ATTRIBUTE_STRING_LENGTH = 1024;
export const MAX_SPAN_NAME_LENGTH = 512;
export const MAX_STATUS_MESSAGE_LENGTH = 512;

export interface SpanParent {
  traceId: string;
  spanId: string;
  traceFlags: string;
  tracestate?: string;
}

export interface StartSpanOptions {
  name: string;
  kind?: SpanKind;
  parent?: SpanParent | null;
  attributes?: Record<string, SpanAttributeValue>;
}

export interface SpanHandle {
  readonly context: ActiveSpanContext;
  setAttribute(key: string, value: SpanAttributeValue): void;
  setAttributes(attributes: Record<string, SpanAttributeValue>): void;
  setStatus(code: SpanStatus, message?: string): void;
  end(): void;
}

export interface Telemetry {
  readonly config: TracingConfig;
  readonly serviceName: string;
  startSpan(options: StartSpanOptions): SpanHandle;
  flush(): Promise<void>;
}

export interface TelemetryOptions {
  env?: NodeJS.ProcessEnv;
  serviceName?: string;
  onSpan?: (record: SpanRecord) => void;
  fetchFn?: typeof fetch;
  now?: () => number;
  generateIds?: () => { traceId: string; spanId: string };
}

const UNSAFE_ATTRIBUTE_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function randomNonZeroHex(
  bytes: number,
  validator: (value: string) => boolean,
): string {
  for (;;) {
    const id = randomBytes(bytes).toString("hex");
    if (validator(id)) return id;
  }
}

function defaultGenerateIds(): { traceId: string; spanId: string } {
  return {
    traceId: randomNonZeroHex(16, isValidTraceId),
    spanId: randomNonZeroHex(8, isValidSpanId),
  };
}

function traceFlagsOrDefault(value: string | undefined): string {
  return typeof value === "string" && /^[0-9a-f]{2}$/.test(value)
    ? value
    : "01";
}

function normalizeAttributeValue(value: unknown): SpanAttributeValue | undefined {
  if (typeof value === "string") {
    return value.length > MAX_ATTRIBUTE_STRING_LENGTH
      ? value.slice(0, MAX_ATTRIBUTE_STRING_LENGTH)
      : value;
  }
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  return undefined;
}

function toEpochNanos(nowMs: number): bigint {
  const safeMs = Number.isFinite(nowMs) ? Math.max(0, Math.trunc(nowMs)) : 0;
  return BigInt(safeMs) * 1_000_000n;
}

export function createTelemetry(options: TelemetryOptions = {}): Telemetry {
  const config = loadTracingConfig(
    options.env ?? process.env,
    options.serviceName ?? "api",
  );
  const now = options.now ?? (() => Date.now());
  const generateIds = options.generateIds ?? defaultGenerateIds;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const inflight = new Set<Promise<void>>();

  const sendExport = async (record: SpanRecord): Promise<void> => {
    if (fetchFn === undefined || config.endpoint === undefined) return;
    const payload = toOtlpTraceRequest([record], {
      serviceName: config.serviceName,
    });
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...config.headers,
    };
    const response = await fetchFn(config.endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
    if (response !== undefined && typeof response.text === "function") {
      await response.text().catch(() => undefined);
    }
  };

  const enqueueExport = (record: SpanRecord): void => {
    const task = Promise.resolve()
      .then(() => sendExport(record))
      .catch(() => undefined)
      .finally(() => {
        inflight.delete(task);
      });
    inflight.add(task);
  };

  return {
    config,
    serviceName: config.serviceName,
    startSpan(startOptions: StartSpanOptions): SpanHandle {
      const name =
        typeof startOptions.name === "string" && startOptions.name.trim() !== ""
          ? startOptions.name.trim().slice(0, MAX_SPAN_NAME_LENGTH)
          : "unnamed";
      const kind: SpanKind = startOptions.kind ?? "internal";
      const ambient =
        startOptions.parent === undefined
          ? currentSpanContext()
          : startOptions.parent;
      const generated = generateIds();
      const hasParent =
        ambient !== null &&
        ambient !== undefined &&
        isValidTraceId(ambient.traceId) &&
        isValidSpanId(ambient.spanId);

      let traceId: string;
      let parentSpanId: string | undefined;
      let traceFlags: string;
      let tracestate: string | undefined;
      if (hasParent && ambient !== null && ambient !== undefined) {
        traceId = ambient.traceId;
        parentSpanId = ambient.spanId;
        traceFlags = traceFlagsOrDefault(ambient.traceFlags);
        tracestate = normalizeTracestate(ambient.tracestate);
      } else {
        traceId = isValidTraceId(generated.traceId)
          ? generated.traceId
          : randomNonZeroHex(16, isValidTraceId);
        traceFlags = "01";
      }
      let spanId = isValidSpanId(generated.spanId)
        ? generated.spanId
        : randomNonZeroHex(8, isValidSpanId);
      if (parentSpanId !== undefined && spanId === parentSpanId) {
        spanId = randomNonZeroHex(8, isValidSpanId);
      }

      const context: ActiveSpanContext = {
        traceId,
        spanId,
        ...(parentSpanId !== undefined ? { parentSpanId } : {}),
        traceFlags,
        ...(tracestate !== undefined ? { tracestate } : {}),
        name,
      };
      const startNanos = toEpochNanos(now());
      const attributes = new Map<string, SpanAttributeValue>();
      let status: { code: SpanStatus; message?: string } = { code: "unset" };
      let ended = false;

      const setAttribute = (key: string, value: SpanAttributeValue): void => {
        if (ended) return;
        if (typeof key !== "string" || key === "") return;
        if (UNSAFE_ATTRIBUTE_KEYS.has(key)) return;
        if (!attributes.has(key) && attributes.size >= MAX_SPAN_ATTRIBUTES) {
          return;
        }
        const normalized = normalizeAttributeValue(value);
        if (normalized === undefined) return;
        attributes.set(key, normalized);
      };

      if (startOptions.attributes !== undefined) {
        for (const [key, value] of Object.entries(startOptions.attributes)) {
          setAttribute(key, value);
        }
      }

      return {
        context,
        setAttribute,
        setAttributes(next: Record<string, SpanAttributeValue>): void {
          if (next !== null && typeof next === "object") {
            for (const [key, value] of Object.entries(next)) {
              setAttribute(key, value);
            }
          }
        },
        setStatus(code: SpanStatus, message?: string): void {
          if (ended) return;
          const normalizedCode: SpanStatus =
            code === "ok" || code === "error" ? code : "unset";
          const normalizedMessage =
            typeof message === "string" && message !== ""
              ? message.slice(0, MAX_STATUS_MESSAGE_LENGTH)
              : undefined;
          status = {
            code: normalizedCode,
            ...(normalizedMessage !== undefined
              ? { message: normalizedMessage }
              : {}),
          };
        },
        end(): void {
          if (ended) return;
          ended = true;
          const endNanosRaw = toEpochNanos(now());
          const endNanos = endNanosRaw < startNanos ? startNanos : endNanosRaw;
          const attributeRecord: Record<string, SpanAttributeValue> = {};
          for (const [key, value] of attributes) {
            attributeRecord[key] = value;
          }
          const record: SpanRecord = {
            traceId,
            spanId,
            ...(parentSpanId !== undefined ? { parentSpanId } : {}),
            traceFlags,
            ...(tracestate !== undefined ? { tracestate } : {}),
            name,
            kind,
            startTimeUnixNano: startNanos.toString(),
            endTimeUnixNano: endNanos.toString(),
            attributes: attributeRecord,
            status,
          };
          if (config.exporter === "none") return;
          if (options.onSpan !== undefined) {
            try {
              // Run under the ending span so span logs carry its own ids even
              // when a parent span context is active.
              runWithSpanContext(context, () => options.onSpan!(record));
            } catch {
              // Observability callbacks must never affect caller behavior.
            }
          }
          if (config.exportOtlp && config.endpoint !== undefined) {
            enqueueExport(record);
          }
        },
      };
    },
    async flush(): Promise<void> {
      while (inflight.size > 0) {
        await Promise.allSettled([...inflight]);
      }
    },
  };
}
