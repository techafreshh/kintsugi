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
const ERROR_OUTCOME_ALIASES = new Set([
  "error",
  "errored",
  "exception",
  "cancelled",
  "canceled",
  "abort",
  "aborted",
  "crash",
  "crashed",
  "timeout",
  "timed-out",
  "timedout",
]);
const FAILED_OUTCOME_ALIASES = new Set([
  "failed",
  "fail",
  "failure",
  "warning",
  "partial",
  "incomplete",
  "unsuccessful",
  "not-passed",
  "notpassed",
]);
const PASSED_OUTCOME_ALIASES = new Set([
  "passed",
  "pass",
  "success",
  "succeeded",
  "successful",
  "ok",
  "completed",
  "complete",
]);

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
  const rawResult = Object.hasOwn(record, "result") ? record.result : undefined;
  const resultTerminal =
    typeof rawResult === "boolean" || hasMeaningful(rawResult);
  if (
    hasMeaningful(firstDefined(record, ["outcome"])) ||
    hasMeaningful(firstDefined(record, ["finalResult", "final_result"])) ||
    resultTerminal ||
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

function booleanFlag(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (
    ["true", "1", "yes", "pass", "passed", "ok", "success", "succeeded", "completed"].includes(
      key,
    )
  ) {
    return true;
  }
  if (
    ["false", "0", "no", "fail", "failed", "failure", "error", "errored", "cancelled", "canceled"].includes(
      key,
    )
  ) {
    return false;
  }
  return null;
}

function identifyTerminalOutcome(record: UnknownRecord): boolean | null {
  for (const key of ["passed", "ok", "success"]) {
    if (!Object.hasOwn(record, key) || record[key] === undefined) continue;
    const parsed = booleanFlag(record[key]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function classifyOutcomeAlias(value: unknown): "error" | "failed" | "passed" | null {
  const key = keyOf(value);
  if (key === "") return null;
  if (ERROR_OUTCOME_ALIASES.has(key)) return "error";
  if (FAILED_OUTCOME_ALIASES.has(key)) return "failed";
  if (PASSED_OUTCOME_ALIASES.has(key)) return "passed";
  return null;
}

/** Parses an embedded `result` object (raw or JSON string) for nested signals. */
export function nestedResultRecord(record: UnknownRecord): UnknownRecord | null {
  if (!Object.hasOwn(record, "result")) return null;
  const parsed = parseMaybeJson(record.result);
  return isRecord(parsed) ? unwrapRecord(parsed) : null;
}

function rawAssertionsFailed(record: UnknownRecord): boolean {
  const assertions = record.assertions;
  if (!Array.isArray(assertions)) return false;
  return assertions.some((entry) => {
    if (!isRecord(entry)) return false;
    if (identifyTerminalOutcome(entry) === false) return true;
    const status = classifyOutcomeAlias(entry.status);
    return status === "error" || status === "failed";
  });
}

interface OutcomeSignals {
  error: boolean;
  failed: boolean;
  passed: boolean;
}

function resultSignals(value: unknown, depth: number): OutcomeSignals {
  const signals: OutcomeSignals = { error: false, failed: false, passed: false };
  if (depth > 4 || value === undefined || value === null) return signals;
  const parsed = parseMaybeJson(value);
  if (typeof parsed === "boolean") {
    if (parsed) signals.passed = true;
    else signals.failed = true;
    return signals;
  }
  if (typeof parsed === "number") {
    if (parsed === 0) signals.failed = true;
    else signals.passed = true;
    return signals;
  }
  if (typeof parsed === "string") {
    const flag = booleanFlag(parsed);
    if (flag !== null) {
      if (flag) signals.passed = true;
      else signals.failed = true;
      return signals;
    }
    const alias = classifyOutcomeAlias(parsed);
    if (alias === "error") signals.error = true;
    else if (alias === "failed") signals.failed = true;
    else if (alias === "passed") signals.passed = true;
    else if (parsed.trim() !== "") signals.failed = true;
    return signals;
  }
  if (isRecord(parsed)) {
    return recordSignals(unwrapRecord(parsed), depth + 1);
  }
  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      const nested = isRecord(entry)
        ? recordSignals(unwrapRecord(entry), depth + 1)
        : resultSignals(entry, depth + 1);
      signals.error ||= nested.error;
      signals.failed ||= nested.failed;
      signals.passed ||= nested.passed;
    }
  }
  return signals;
}

function recordSignals(record: UnknownRecord, depth = 0): OutcomeSignals {
  const signals: OutcomeSignals = { error: false, failed: false, passed: false };
  if (depth > 4) return signals;
  const explicitError = firstDefined(record, [
    "error",
    "error_message",
    "errorMessage",
  ]);
  const errorCode = firstText(record, ["errorCode", "error_code"]);
  const errorDetails = firstDefined(record, ["errorDetails", "error_details"]);
  if (
    hasMeaningful(explicitError) ||
    errorCode !== null ||
    hasMeaningful(errorDetails)
  ) {
    signals.error = true;
  }
  for (const value of [
    firstDefined(record, ["status", "state", "phase"]),
    firstDefined(record, ["outcome"]),
    firstDefined(record, ["finalResult", "final_result"]),
  ]) {
    const classification = classifyOutcomeAlias(value);
    if (classification === "error") signals.error = true;
    else if (classification === "failed") signals.failed = true;
    else if (classification === "passed") signals.passed = true;
  }
  if (Object.hasOwn(record, "result")) {
    const nested = resultSignals(record.result, depth + 1);
    signals.error ||= nested.error;
    signals.failed ||= nested.failed;
    signals.passed ||= nested.passed;
  }
  const terminal = identifyTerminalOutcome(record);
  if (terminal === false) signals.failed = true;
  else if (terminal === true) signals.passed = true;
  if (failedCaseCount(record) > 0) signals.failed = true;
  if (rawAssertionsFailed(record)) signals.failed = true;
  return signals;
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
  const signals = recordSignals(record);
  if (signals.error) return "error";
  if (
    signals.failed ||
    explicitAssertions.some((assertion) => !assertion.passed)
  ) {
    return "failed";
  }
  return "passed";
}
