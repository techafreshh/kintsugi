/**
 * Replay row mapping (issue #97): shared SELECT column list and tolerant
 * snake_case row -> ReplayRecord mapping with legacy `result` fallbacks for
 * rows written before the replay report columns existed.
 */
import { normalizeReplayAssertions } from "../replay/assertions.js";
import { normalizeReplayOutcome } from "../replay/report.js";
import type { ReplayRecord } from "../replay/types.js";

export const REPLAY_COLUMNS = `id, tenant_id, failure_id, patch_id, status,
  runner_type, assertions, outcome, mocked_calls, violations,
  logs_object_key, duration_ms, started_at, completed_at, result, created_at`;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toNullableIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  const text = String(value).trim();
  if (text === "") return null;
  const parsed = new Date(text);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : text;
}

function parseJson(value: unknown, fallback: unknown = null): unknown {
  if (typeof value !== "string") {
    return value === undefined || value === null ? fallback : value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fallback;
  }
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.round(numeric));
}

function firstDefined(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) {
      return record[key];
    }
  }
  return undefined;
}

function numberWithLegacyFallback(
  column: unknown,
  result: UnknownRecord,
  keys: readonly string[],
): number {
  const current = finiteNumber(column);
  if (current !== null && current !== 0) return current;
  const legacy = finiteNumber(firstDefined(result, keys));
  if (legacy !== null) return legacy;
  return current ?? 0;
}

function stringWithLegacyFallback(
  column: unknown,
  result: UnknownRecord,
  keys: readonly string[],
): string | null {
  const current = nullableString(column);
  if (current !== null && current.trim() !== "") return current;
  const legacy = firstDefined(result, keys);
  if (typeof legacy === "string" && legacy.trim() !== "") return legacy.trim();
  return null;
}

export function mapReplayRow(row: Record<string, unknown>): ReplayRecord {
  const rawResult = parseJson(row.result, {});
  const resultRecord: UnknownRecord = isRecord(rawResult) ? rawResult : {};

  const columnAssertions = parseJson(row.assertions, []);
  let assertions = normalizeReplayAssertions(columnAssertions);
  if (assertions.length === 0) {
    assertions = normalizeReplayAssertions(resultRecord.assertions);
  }

  let outcome = normalizeReplayOutcome(row.outcome);
  if (outcome === null) outcome = normalizeReplayOutcome(resultRecord.outcome);
  if (outcome === null) {
    const status = nullableString(row.status);
    if (status !== null) {
      const statusOutcome = normalizeReplayOutcome(status);
      if (statusOutcome === "passed" || statusOutcome === "failed" || statusOutcome === "error") {
        outcome = statusOutcome;
      }
    }
  }

  const status = String(row.status ?? "queued");
  const startedAt =
    toNullableIso(row.started_at) ??
    toNullableIso(
      firstDefined(resultRecord, ["started_at", "startedAt"]),
    );

  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    failureId: nullableString(row.failure_id),
    patchId: nullableString(row.patch_id),
    status,
    runnerType:
      stringWithLegacyFallback(row.runner_type, resultRecord, [
        "runner_type",
        "runnerType",
        "strategy",
      ]) ?? "runner",
    assertions,
    outcome,
    mockedCalls: numberWithLegacyFallback(row.mocked_calls, resultRecord, [
      "mocked_calls",
      "mockedCalls",
    ]),
    violations: numberWithLegacyFallback(row.violations, resultRecord, [
      "violations",
    ]),
    logsObjectKey: stringWithLegacyFallback(row.logs_object_key, resultRecord, [
      "logs_object_key",
      "logsObjectKey",
    ]),
    durationMs: numberWithLegacyFallback(row.duration_ms, resultRecord, [
      "duration_ms",
      "durationMs",
    ]),
    startedAt,
    completedAt:
      toNullableIso(row.completed_at) ??
      toNullableIso(
        firstDefined(resultRecord, ["completed_at", "completedAt"]),
      ),
    result: rawResult,
    createdAt: toIso(row.created_at),
  };
}
