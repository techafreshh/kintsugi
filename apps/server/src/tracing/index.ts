/** Public tracing surface (issue #423): W3C context, spans, OTLP export, HTTP. */
export {
  loadTracingConfig,
  parseOtlpHeaders,
  DEFAULT_OTLP_TIMEOUT_MS,
  DEFAULT_OTLP_TRACES_ENDPOINT,
  type TraceExporterMode,
  type TracingConfig,
} from "./config.js";
export {
  currentSpanContext,
  outgoingTraceHeaders,
  runWithSpanContext,
  type ActiveSpanContext,
} from "./context.js";
export {
  spanKindCode,
  spanStatusCode,
  toOtlpSpan,
  toOtlpTraceRequest,
  toOtlpValue,
  type OtlpAttributeValue,
  type OtlpKeyValue,
  type OtlpResource,
  type OtlpSpan,
  type OtlpTraceRequest,
  type SpanAttributeValue,
  type SpanKind,
  type SpanRecord,
  type SpanStatus,
} from "./otlp.js";
export {
  createTelemetry,
  MAX_ATTRIBUTE_STRING_LENGTH,
  MAX_SPAN_ATTRIBUTES,
  MAX_SPAN_NAME_LENGTH,
  MAX_STATUS_MESSAGE_LENGTH,
  type SpanHandle,
  type SpanParent,
  type StartSpanOptions,
  type Telemetry,
  type TelemetryOptions,
} from "./telemetry.js";
export { createSpanLogEmitter, spanLogFields } from "./span-log.js";
export {
  applyTraceHeaders,
  readTraceHeader,
  spanPath,
  startHttpTrace,
  type HttpHeaderSource,
  type HttpTrace,
  type HttpTraceRequest,
  type HttpTraceRunOptions,
} from "./http.js";
