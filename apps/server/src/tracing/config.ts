/**
 * OpenTelemetry-compatible tracing configuration parsed from standard
 * `OTEL_*` environment variables. No header values are logged.
 */

export type TraceExporterMode = "none" | "otlp";

export interface TracingConfig {
  serviceName: string;
  exporter: TraceExporterMode;
  endpoint?: string;
  headers: Record<string, string>;
  timeoutMs: number;
  exportOtlp: boolean;
  emitSpanLog: boolean;
}

export const DEFAULT_OTLP_TRACES_ENDPOINT =
  "http://localhost:4318/v1/traces";
export const DEFAULT_OTLP_TIMEOUT_MS = 10000;

function trimmed(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const result = value.trim();
  return result === "" ? undefined : result;
}

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Parse `OTEL_EXPORTER_OTLP_HEADERS` `key=value,key2=value2` pairs. */
export function parseOtlpHeaders(
  value: string | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (typeof value !== "string") return result;
  for (const segment of value.split(",")) {
    const trimmedSegment = segment.trim();
    if (trimmedSegment === "") continue;
    const separator = trimmedSegment.indexOf("=");
    if (separator <= 0) continue;
    const key = decodePart(trimmedSegment.slice(0, separator).trim());
    const headerValue = decodePart(trimmedSegment.slice(separator + 1).trim());
    if (key === "") continue;
    result[key] = headerValue;
  }
  return result;
}

function parsePositiveTimeout(value: string | undefined): number | undefined {
  const raw = trimmed(value);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.trunc(parsed);
}

function appendTracesPath(baseEndpoint: string): string {
  return `${baseEndpoint.replace(/\/+$/, "")}/v1/traces`;
}

export function loadTracingConfig(
  env: NodeJS.ProcessEnv = process.env,
  defaultServiceName = "api",
): TracingConfig {
  const serviceName =
    trimmed(env.OTEL_SERVICE_NAME) ?? trimmed(defaultServiceName) ?? "kintsugi";
  const exporterRaw = trimmed(env.OTEL_TRACES_EXPORTER)?.toLowerCase();
  const tracesEndpoint = trimmed(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT);
  const baseEndpoint = trimmed(env.OTEL_EXPORTER_OTLP_ENDPOINT);
  const resolvedEndpoint =
    tracesEndpoint ??
    (baseEndpoint !== undefined ? appendTracesPath(baseEndpoint) : undefined);

  const exporter: TraceExporterMode =
    exporterRaw === "none" ? "none" : "otlp";
  const emitSpanLog = exporter !== "none";
  const exportOtlp =
    exporter !== "none" &&
    (exporterRaw === "otlp" || resolvedEndpoint !== undefined);
  const endpoint =
    exporter === "none"
      ? undefined
      : resolvedEndpoint ??
        (exporterRaw === "otlp" ? DEFAULT_OTLP_TRACES_ENDPOINT : undefined);

  const tracesHeaders = trimmed(env.OTEL_EXPORTER_OTLP_TRACES_HEADERS);
  const genericHeaders = trimmed(env.OTEL_EXPORTER_OTLP_HEADERS);
  const headers = parseOtlpHeaders(tracesHeaders ?? genericHeaders);

  const timeoutMs =
    parsePositiveTimeout(env.OTEL_EXPORTER_OTLP_TRACES_TIMEOUT) ??
    parsePositiveTimeout(env.OTEL_EXPORTER_OTLP_TIMEOUT) ??
    DEFAULT_OTLP_TIMEOUT_MS;

  return {
    serviceName,
    exporter,
    ...(endpoint !== undefined ? { endpoint } : {}),
    headers,
    timeoutMs,
    exportOtlp,
    emitSpanLog,
  };
}
