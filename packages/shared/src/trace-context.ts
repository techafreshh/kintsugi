/**
 * Pure W3C Trace Context contract (issue #423): parses and formats
 * `traceparent`/`tracestate` values without Node or framework imports.
 */

export const TRACEPARENT_HEADER = "traceparent";
export const TRACESTATE_HEADER = "tracestate";

export interface ParsedTraceparent {
  version: string;
  traceId: string;
  parentId: string;
  traceFlags: string;
}

export interface TraceparentInput {
  traceId: string;
  spanId: string;
  traceFlags?: string;
}

const LOWERCASE_HEX = /^[0-9a-f]+$/;
const VERSION_PATTERN = /^[0-9a-f]{2}$/;
const TRACE_FLAGS_PATTERN = /^[0-9a-f]{2}$/;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);
const MAX_TRACESTATE_LENGTH = 512;
const TRACESTATE_CONTROL = /[\u0000-\u001f\u007f]/;

export function isValidTraceId(value: string): boolean {
  return (
    typeof value === "string" &&
    value.length === 32 &&
    LOWERCASE_HEX.test(value) &&
    value !== ZERO_TRACE_ID
  );
}

export function isValidSpanId(value: string): boolean {
  return (
    typeof value === "string" &&
    value.length === 16 &&
    LOWERCASE_HEX.test(value) &&
    value !== ZERO_SPAN_ID
  );
}

function isValidTraceFlags(value: string): boolean {
  return value.length === 2 && TRACE_FLAGS_PATTERN.test(value);
}

/** Parse a W3C `traceparent` header value; returns undefined when invalid. */
export function parseTraceparent(
  value: string | null | undefined,
): ParsedTraceparent | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const parts = trimmed.split("-");
  if (parts.length < 4) return undefined;
  const [version, traceId, parentId, traceFlags] = parts as [
    string,
    string,
    string,
    string,
  ];
  if (!VERSION_PATTERN.test(version) || version === "ff") return undefined;
  // Version 00 is fixed-width; only newer versions may append extra fields.
  if (version === "00" && parts.length !== 4) return undefined;
  if (!isValidTraceId(traceId)) return undefined;
  if (!isValidSpanId(parentId)) return undefined;
  if (!isValidTraceFlags(traceFlags)) return undefined;
  return { version, traceId, parentId, traceFlags };
}

/** Format an outgoing W3C `traceparent` header value (version 00). */
export function formatTraceparent(input: TraceparentInput): string {
  if (!isValidTraceId(input.traceId)) {
    throw new Error("invalid traceId for traceparent");
  }
  if (!isValidSpanId(input.spanId)) {
    throw new Error("invalid spanId for traceparent");
  }
  const flags =
    input.traceFlags !== undefined && isValidTraceFlags(input.traceFlags)
      ? input.traceFlags
      : "01";
  return `00-${input.traceId}-${input.spanId}-${flags}`;
}

/** Normalize a `tracestate` header value; returns undefined when unsafe/blank. */
export function normalizeTracestate(
  value: string | null | undefined,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (trimmed.length > MAX_TRACESTATE_LENGTH) return undefined;
  if (TRACESTATE_CONTROL.test(trimmed)) return undefined;
  return trimmed;
}
