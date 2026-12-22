/**
 * Pure OTLP/HTTP JSON span mapping (issue #423): canonical field names,
 * integer span kinds/status codes, nanosecond timestamps, and resource attrs.
 */

export type SpanKind =
  | "internal"
  | "server"
  | "client"
  | "producer"
  | "consumer";
export type SpanStatus = "unset" | "ok" | "error";
export type SpanAttributeValue = string | number | boolean;

export interface SpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceFlags: string;
  tracestate?: string;
  name: string;
  kind: SpanKind;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: Record<string, SpanAttributeValue>;
  status: { code: SpanStatus; message?: string };
}

export interface OtlpResource {
  serviceName: string;
}

export interface OtlpAttributeValue {
  stringValue?: string;
  intValue?: string;
  doubleValue?: number;
  boolValue?: boolean;
}

export interface OtlpKeyValue {
  key: string;
  value: OtlpAttributeValue;
}

export interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtlpKeyValue[];
  status: { code: number; message?: string };
}

export interface OtlpTraceRequest {
  resourceSpans: Array<{
    resource: { attributes: OtlpKeyValue[] };
    scopeSpans: Array<{
      scope: { name: string };
      spans: OtlpSpan[];
    }>;
  }>;
}

const SPAN_KIND_CODES: Record<SpanKind, number> = {
  internal: 1,
  server: 2,
  client: 3,
  producer: 4,
  consumer: 5,
};

const SPAN_STATUS_CODES: Record<SpanStatus, number> = {
  unset: 0,
  ok: 1,
  error: 2,
};

export function spanKindCode(kind: SpanKind): number {
  return SPAN_KIND_CODES[kind] ?? SPAN_KIND_CODES.internal;
}

export function spanStatusCode(status: SpanStatus): number {
  return SPAN_STATUS_CODES[status] ?? SPAN_STATUS_CODES.unset;
}

export function toOtlpValue(value: SpanAttributeValue): OtlpAttributeValue {
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") {
    if (Number.isInteger(value)) return { intValue: String(value) };
    return { doubleValue: value };
  }
  return { stringValue: String(value) };
}

function toOtlpAttributes(
  attributes: Record<string, SpanAttributeValue>,
): OtlpKeyValue[] {
  return Object.keys(attributes)
    .sort()
    .map((key) => ({
      key,
      value: toOtlpValue(attributes[key] as SpanAttributeValue),
    }));
}

export function toOtlpSpan(record: SpanRecord): OtlpSpan {
  const status: { code: number; message?: string } = {
    code: spanStatusCode(record.status.code),
  };
  if (record.status.message !== undefined && record.status.message !== "") {
    status.message = record.status.message;
  }
  return {
    traceId: record.traceId,
    spanId: record.spanId,
    ...(record.parentSpanId !== undefined
      ? { parentSpanId: record.parentSpanId }
      : {}),
    name: record.name,
    kind: spanKindCode(record.kind),
    startTimeUnixNano: record.startTimeUnixNano,
    endTimeUnixNano: record.endTimeUnixNano,
    attributes: toOtlpAttributes(record.attributes),
    status,
  };
}

export function toOtlpTraceRequest(
  spans: ReadonlyArray<SpanRecord>,
  resource: OtlpResource,
): OtlpTraceRequest {
  const resourceAttributes: OtlpKeyValue[] = [
    { key: "service.name", value: { stringValue: resource.serviceName } },
    { key: "telemetry.sdk.name", value: { stringValue: "kintsugi" } },
    { key: "telemetry.sdk.language", value: { stringValue: "nodejs" } },
  ];
  return {
    resourceSpans: [
      {
        resource: { attributes: resourceAttributes },
        scopeSpans: [
          {
            scope: { name: "kintsugi" },
            spans: spans.map((span) => toOtlpSpan(span)),
          },
        ],
      },
    ],
  };
}
