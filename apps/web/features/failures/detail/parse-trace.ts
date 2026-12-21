/**
 * Tolerant normalization of LLM trace rows on the failure detail payload
 * (issue #344). Accepts snake_case and camelCase aliases, never throws, and
 * drops malformed entries.
 */
import {
  finiteNumber,
  firstRaw,
  firstString,
  isRecord,
  nonNegativeInt,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import type { FailureDetailTrace } from "@/features/failures/detail/types";

function parseTrace(
  entry: UnknownRecord,
  index: number,
): FailureDetailTrace {
  const cost = finiteNumber(firstRaw(entry, ["cost"]));
  const parsedVerdict = firstRaw(entry, ["parsed_verdict", "parsedVerdict"]);
  return {
    id:
      firstString(entry, ["id", "trace_id", "traceId"]) ??
      `trace-${index + 1}`,
    failureId: firstString(entry, ["failure_id", "failureId"]),
    diagnosisId: firstString(entry, ["diagnosis_id", "diagnosisId"]),
    stage: firstString(entry, ["stage"]) ?? "diagnose",
    model: firstString(entry, ["model"]),
    mode: firstString(entry, ["mode"]),
    durationMs: nonNegativeInt(
      firstRaw(entry, ["duration_ms", "durationMs"]),
      0,
    ),
    tokensIn: nonNegativeInt(firstRaw(entry, ["tokens_in", "tokensIn"]), 0),
    tokensOut: nonNegativeInt(firstRaw(entry, ["tokens_out", "tokensOut"]), 0),
    cost: cost === null ? 0 : Math.max(0, cost),
    prompt: firstString(entry, ["prompt"]),
    response: firstString(entry, ["response"]),
    parsedVerdict: parsedVerdict === undefined ? null : parsedVerdict,
    error: firstString(entry, ["error", "error_message", "errorMessage"]),
    createdAt: firstString(entry, ["created_at", "createdAt"]),
  };
}

/** Parses traces from the primary list, falling back to `llm_traces`. */
export function parseTraces(
  primary: unknown,
  fallback?: unknown,
): FailureDetailTrace[] {
  const source =
    Array.isArray(primary) && primary.length > 0
      ? primary
      : Array.isArray(fallback) && fallback.length > 0
        ? fallback
        : Array.isArray(primary)
          ? primary
          : [];
  const traces: FailureDetailTrace[] = [];
  for (const entry of source) {
    if (!isRecord(entry)) continue;
    traces.push(parseTrace(entry, traces.length));
  }
  return traces;
}
