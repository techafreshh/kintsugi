/**
 * Shared HTTP serialization for replay rows/reports (issue #97): snake_case
 * report fields with legacy `result` fallbacks, reused by replay routes and
 * failure detail responses.
 */
import {
  normalizeReplayAssertions,
  type ReplayAssertion,
} from "../replay/assertions.js";
import { normalizeReplayOutcome } from "../replay/report.js";
import { redactJson } from "../security/redact.js";
import type { FailureReplay } from "../failures/types.js";
import type { ReplayRecord } from "../replay/types.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstDefined(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) {
      return record[key];
    }
  }
  return undefined;
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.round(numeric));
}

function stringOrNull(value: unknown): string | null {
  if (typeof value !== "string") return value === null || value === undefined ? null : String(value);
  return value;
}

export function serializeReplay(
  replay: FailureReplay | ReplayRecord,
): Record<string, unknown> {
  const record = replay as unknown as UnknownRecord;
  const rawResult = record.result;
  const resultRecord: UnknownRecord = isRecord(rawResult) ? rawResult : {};

  const assertionsValue = record.assertions ?? resultRecord.assertions;
  const redactedAssertions = redactJson(
    normalizeReplayAssertions(assertionsValue),
  );
  const assertions: ReplayAssertion[] = Array.isArray(redactedAssertions)
    ? (redactedAssertions as ReplayAssertion[])
    : [];

  const violations =
    finiteNumber(record.violations) ??
    finiteNumber(resultRecord.violations) ??
    0;

  const rawOutcome = record.outcome ?? resultRecord.outcome;
  let outcome = normalizeReplayOutcome(rawOutcome);
  if (outcome === null) {
    const statusOutcome = normalizeReplayOutcome(record.status);
    if (statusOutcome === "passed" || statusOutcome === "failed" || statusOutcome === "error") {
      outcome = statusOutcome;
    }
  }
  if (outcome === "passed" && violations > 0) outcome = "failed";

  const runnerType =
    stringOrNull(
      firstDefined(record, ["runnerType", "runner_type"]),
    ) ??
    stringOrNull(
      firstDefined(resultRecord, ["runner_type", "runnerType", "strategy"]),
    ) ??
    "runner";

  const mockedCalls =
    finiteNumber(record.mockedCalls) ??
    finiteNumber(resultRecord.mocked_calls) ??
    finiteNumber(resultRecord.mockedCalls) ??
    0;
  const durationMs =
    finiteNumber(record.durationMs) ??
    finiteNumber(resultRecord.duration_ms) ??
    finiteNumber(resultRecord.durationMs) ??
    0;
  const logsObjectKey =
    stringOrNull(record.logsObjectKey) ??
    stringOrNull(
      firstDefined(resultRecord, ["logs_object_key", "logsObjectKey"]),
    );
  const startedAt =
    stringOrNull(record.startedAt) ??
    stringOrNull(firstDefined(resultRecord, ["started_at", "startedAt"]));
  const completedAt =
    stringOrNull(record.completedAt) ??
    stringOrNull(firstDefined(resultRecord, ["completed_at", "completedAt"]));

  const id = String(record.id ?? "");
  const serialized: Record<string, unknown> = {
    id,
    replay_id: id,
    tenant_id: String(record.tenantId ?? ""),
    failure_id: stringOrNull(record.failureId),
    patch_id: stringOrNull(record.patchId),
    status: String(record.status ?? "queued"),
    runner_type: runnerType,
    strategy: runnerType,
    assertions,
    failed_assertions:
      outcome === "failed"
        ? assertions
            .filter((assertion) => !assertion.passed)
            .map((assertion) => assertion.name)
        : [],
    outcome,
    mocked_calls: mockedCalls,
    violations,
    logs_object_key: logsObjectKey,
    duration_ms: durationMs,
    started_at: startedAt,
    completed_at: completedAt,
    result:
      rawResult === undefined || rawResult === null
        ? rawResult
        : redactJson(rawResult),
    created_at: stringOrNull(record.createdAt),
  };
  return redactJson(serialized) as Record<string, unknown>;
}
