/**
 * Structured span log fields (issue #423): maps completed span records onto
 * one JSON log line with trace correlation fields.
 */
import { formatTraceparent } from "@kintsugi/shared";
import type { Logger } from "../logging/logger.js";
import { spanStatusCode, type SpanRecord } from "./otlp.js";

export function spanLogFields(record: SpanRecord): Record<string, unknown> {
  const durationNs = (() => {
    try {
      const diff = BigInt(record.endTimeUnixNano) - BigInt(record.startTimeUnixNano);
      return diff > 0n ? diff : 0n;
    } catch {
      return 0n;
    }
  })();
  const durationMs = Math.round(Number(durationNs) / 1000) / 1000;
  const fields: Record<string, unknown> = {
    trace_id: record.traceId,
    span_id: record.spanId,
    ...(record.parentSpanId !== undefined
      ? { parent_span_id: record.parentSpanId }
      : {}),
    traceparent: formatTraceparent({
      traceId: record.traceId,
      spanId: record.spanId,
      traceFlags: record.traceFlags,
    }),
    trace_flags: record.traceFlags,
    name: record.name,
    kind: record.kind,
    start_time_unix_nano: record.startTimeUnixNano,
    end_time_unix_nano: record.endTimeUnixNano,
    duration_ms: durationMs,
    status: record.status.code,
    status_code: spanStatusCode(record.status.code),
    attributes: record.attributes,
  };
  return fields;
}

export function createSpanLogEmitter(
  logger: Logger,
): (record: SpanRecord) => void {
  return (record: SpanRecord): void => {
    logger.info("span", spanLogFields(record));
  };
}
