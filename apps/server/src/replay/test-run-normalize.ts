/**
 * Pure n8n evaluation test-run payload normalization (issue #100): unwraps
 * wrapper keys, decides terminal versus pending state, and derives the replay
 * outcome from loose upstream status/result/assertion fields. No I/O.
 */
import type { ReplayAssertion } from "./assertions.js";

export type UnknownRecord = Record<string, unknown>;

const WRAPPER_KEYS = ["data", "report", "testRun", "test_run", "run"] as const;
export const PENDING_STATUSES = new Set([
  "new",
  "running",
  "pending",
  "queued",
  "created",
  "in_progress",
  "in-progress",
  "started",
  "processing",
]);
const ERROR_STATUSES = new Set([
  "error",
  "errored",
  "cancelled",
  "canceled",
  "failed",
  "failure",
  "aborted",
]);
const FAILED_STATUSES = new Set(["warning", "partial", "incomplete"]);

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed === "" || !/^[{[]/.test(trimmed)) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

export function firstDefined(
  record: UnknownRecord,
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) {
      return record[key];
    }
  }
  return undefined;
}

export function textValue(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export function firstText(
  record: UnknownRecord,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = textValue(record[key]);
    if (value !== null) return value;
  }
  return null;
}

function numberValue(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "boolean") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.round(numeric));
}

export function maybeNumber(
  record: UnknownRecord,
  keys: readonly string[],
): number | null {
  return numberValue(firstDefined(record, keys));
}

export function keyOf(value: unknown): string {
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/[\s_]+/g, "-")
    : "";
}

export function hasMeaningful(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.keys(value).length > 0;
  return true;
}

function unwrapRecord(record: UnknownRecord, depth = 0): UnknownRecord {
  if (depth > 4) return record;
  for (const key of WRAPPER_KEYS) {
    if (!Object.hasOwn(record, key)) continue;
    const inner = parseMaybeJson(record[key]);
    if (!isRecord(inner)) continue;
    const { [key]: _wrapper, ...outer } = record;
    return { ...outer, ...unwrapRecord(inner, depth + 1) };
  }
  return record;
}

/** Unwraps `data`/`report`/`testRun`/`test_run`/`run` and merges outer fields. */
export function normalizeTestRunRecord(value: unknown): UnknownRecord {
  const parsed = parseMaybeJson(value);
  if (!isRecord(parsed)) return {};
  return unwrapRecord(parsed);
}

function testRunStatus(record: UnknownRecord): string {
  return keyOf(firstDefined(record, ["status", "state", "phase"]));
}

/**
 * True once the test run carries a terminal status, or report fields when no
 * status is present. An explicit pending status is always decisive: running
 * payloads from n8n routinely include `testCaseCount` and `assertions: []`.
 */
export function isTerminalTestRun(value: unknown): boolean {
  const record = normalizeTestRunRecord(value);
  const status = testRunStatus(record);
  if (status !== "") return !PENDING_STATUSES.has(status);
  const assertions = record.assertions;
  if (
    hasMeaningful(firstDefined(record, ["outcome"])) ||
    hasMeaningful(firstDefined(record, ["finalResult", "final_result"])) ||
    hasMeaningful(firstDefined(record, ["result"])) ||
    record.passed !== undefined ||
    record.ok !== undefined ||
    record.success !== undefined ||
    (Array.isArray(assertions) && assertions.length > 0)
  ) {
    return true;
  }
  return (
    hasMeaningful(firstDefined(record, ["completedAt", "completed_at"])) ||
    hasMeaningful(record.metrics) ||
    hasMeaningful(firstDefined(record, ["errorCode", "error_code"])) ||
    hasMeaningful(firstDefined(record, ["errorDetails", "error_details"]))
  );
}

function identifyTerminalOutcome(record: UnknownRecord): boolean | null {
  const raw = firstDefined(record, ["passed", "ok", "success"]);
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  return null;
}

function failedCaseCount(record: UnknownRecord): number {
  const metrics = isRecord(record.metrics) ? record.metrics : null;
  const containers = [record, ...(metrics !== null ? [metrics] : [])];
  const failedKeys = [
    "failed",
    "failed_cases",
    "failedCases",
    "failed_count",
    "failedCount",
    "failures",
    "failure_count",
    "failureCount",
    "errors",
    "error_count",
    "errorCount",
    "errored",
    "mismatched",
    "mismatch",
    "incorrect",
    "unsuccessful",
  ] as const;
  for (const container of containers) {
    for (const key of failedKeys) {
      if (!Object.hasOwn(container, key)) continue;
      const value = container[key];
      if (Array.isArray(value) && value.length > 0) return value.length;
      const count = numberValue(value);
      if (count !== null && count > 0) return count;
    }
    const total = maybeNumber(container, [
      "testCaseCount",
      "test_case_count",
      "total",
      "totalCases",
      "total_cases",
      "cases",
      "count",
    ]);
    const passed = maybeNumber(container, [
      "passed",
      "passedCases",
      "passed_cases",
      "passing",
      "success",
      "succeeded",
      "successes",
    ]);
    if (total !== null && total > 0 && passed !== null && passed < total) {
      return total - passed;
    }
  }
  return 0;
}

/** Derives the replay outcome from a terminal test-run record. */
export function deriveTestRunOutcome(
  record: UnknownRecord,
  explicitAssertions: ReplayAssertion[],
): "passed" | "failed" | "error" {
  const status = testRunStatus(record);
  const explicitOutcome = keyOf(firstDefined(record, ["outcome"]));
  const finalResult = keyOf(firstDefined(record, ["finalResult", "final_result"]));
  const errorCode = firstText(record, ["errorCode", "error_code"]);
  const errorDetails = firstDefined(record, ["errorDetails", "error_details"]);
  const explicitError = firstDefined(record, ["error", "error_message", "errorMessage"]);

  if (
    hasMeaningful(explicitError) ||
    errorCode !== null ||
    hasMeaningful(errorDetails) ||
    ERROR_STATUSES.has(status) ||
    explicitOutcome === "error" ||
    explicitOutcome === "errored" ||
    explicitOutcome === "exception" ||
    finalResult === "error" ||
    finalResult === "errored"
  ) {
    return "error";
  }
  if (
    explicitOutcome === "failed" ||
    explicitOutcome === "fail" ||
    explicitOutcome === "failure" ||
    explicitOutcome === "warning" ||
    finalResult === "failed" ||
    finalResult === "failure" ||
    finalResult === "warning" ||
    FAILED_STATUSES.has(status) ||
    failedCaseCount(record) > 0 ||
    explicitAssertions.some((assertion) => !assertion.passed) ||
    identifyTerminalOutcome(record) === false
  ) {
    return "failed";
  }
  return "passed";
}
