/**
 * Pure n8n evaluation test-run report mapping (issue #100): normalizes loose
 * test-run responses into the standard replay execution shape with five
 * standard assertions, outcome precedence, timings, logs, and explicit
 * 409-class error results. No I/O, framework, or HTTP imports.
 */
import {
  createDefaultAssertions,
  normalizeAssertionType,
  normalizeReplayAssertions,
  type ReplayAssertion,
} from "./assertions.js";
import type {
  ReplayStrategyExecution,
  ReplayStrategyInput,
} from "./strategy.js";

type UnknownRecord = Record<string, unknown>;

const WRAPPER_KEYS = ["data", "report", "testRun", "test_run", "run"] as const;
const PENDING_STATUSES = new Set([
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

function isRecord(value: unknown): value is UnknownRecord {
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

function firstDefined(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) {
      return record[key];
    }
  }
  return undefined;
}

function textValue(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function firstText(record: UnknownRecord, keys: readonly string[]): string | null {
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

function maybeNumber(record: UnknownRecord, keys: readonly string[]): number | null {
  return numberValue(firstDefined(record, keys));
}

function keyOf(value: unknown): string {
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/[\s_]+/g, "-")
    : "";
}

function nowIso(clock: () => Date | string): string {
  const value = clock();
  if (value instanceof Date) {
    return Number.isFinite(value.getTime())
      ? value.toISOString()
      : new Date().toISOString();
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? parsed.toISOString()
    : new Date().toISOString();
}

function textDate(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function hasMeaningful(value: unknown): boolean {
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

/** True once the test run carries a terminal status or report fields. */
export function isTerminalTestRun(value: unknown): boolean {
  const record = normalizeTestRunRecord(value);
  const status = testRunStatus(record);
  if (status !== "" && !PENDING_STATUSES.has(status)) return true;
  if (
    hasMeaningful(firstDefined(record, ["outcome"])) ||
    hasMeaningful(firstDefined(record, ["finalResult", "final_result"])) ||
    hasMeaningful(firstDefined(record, ["result"])) ||
    record.passed !== undefined ||
    record.ok !== undefined ||
    record.success !== undefined ||
    Array.isArray(record.assertions)
  ) {
    return true;
  }
  if (
    hasMeaningful(firstDefined(record, ["completedAt", "completed_at"])) ||
    hasMeaningful(record.metrics) ||
    hasMeaningful(firstDefined(record, ["errorCode", "error_code"])) ||
    hasMeaningful(firstDefined(record, ["errorDetails", "error_details"])) ||
    hasMeaningful(firstDefined(record, ["testCaseCount", "test_case_count"]))
  ) {
    return true;
  }
  return false;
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

function deriveTestRunOutcome(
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

function mergeAssertions(
  outcome: "passed" | "failed" | "error",
  explicitAssertions: ReplayAssertion[],
): ReplayAssertion[] {
  const standard: ReplayAssertion[] = createDefaultAssertions().map(
    (assertion) => ({ ...assertion, passed: outcome === "passed" }),
  );
  const extras: ReplayAssertion[] = [];
  for (const assertion of explicitAssertions) {
    const canonical =
      normalizeAssertionType(assertion.type) ??
      normalizeAssertionType(assertion.name);
    const index =
      canonical === null
        ? -1
        : standard.findIndex((entry) => entry.type === canonical);
    if (index >= 0) {
      standard[index] = {
        ...standard[index],
        ...assertion,
        name: standard[index].name,
        type: standard[index].type,
        passed: assertion.passed,
      };
    } else {
      extras.push(assertion);
    }
  }
  const assertions = [...standard, ...extras];
  if (outcome !== "passed" && assertions.every((assertion) => assertion.passed)) {
    const name = outcome === "error" ? "test_run_error" : "test_run_failed";
    assertions.push({
      name,
      type: name,
      passed: false,
      actual: outcome,
      message: `test run reported outcome ${outcome}`,
    });
  }
  return assertions;
}

function extractErrorMessage(record: UnknownRecord): string | null {
  const direct = firstDefined(record, [
    "error",
    "error_message",
    "errorMessage",
    "message",
  ]);
  if (direct instanceof Error) return direct.message;
  const directText = textValue(direct);
  if (directText !== null) return directText;
  if (isRecord(direct)) {
    const nested = textValue(direct.message) ?? textValue(direct.code);
    if (nested !== null) return nested;
  }
  const details = firstDefined(record, ["errorDetails", "error_details"]);
  if (isRecord(details)) {
    const nested =
      textValue(details.message) ??
      textValue(details.error) ??
      textValue(details.code);
    if (nested !== null) return nested;
  } else {
    const detailsText = textValue(details);
    if (detailsText !== null) return detailsText;
  }
  return null;
}

/** Maps a terminal n8n test-run record to the standard replay execution. */
export function mapTestRunReport(
  value: unknown,
  input: Pick<ReplayStrategyInput, "startedAt"> & Record<string, unknown>,
  clock: () => Date | string = () => new Date(),
): ReplayStrategyExecution {
  const record = normalizeTestRunRecord(value);
  const explicitAssertions = normalizeReplayAssertions(
    firstDefined(record, ["assertions"]),
  );
  const outcome = deriveTestRunOutcome(record, explicitAssertions);
  const assertions = mergeAssertions(outcome, explicitAssertions);
  const metrics = isRecord(record.metrics) ? record.metrics : null;
  const now = nowIso(clock);
  const startedAt =
    textDate(
      firstDefined(record, [
        "startedAt",
        "started_at",
        "runAt",
        "run_at",
        "createdAt",
        "created_at",
      ]),
    ) ??
    textDate(input.startedAt) ??
    now;
  const completedAt =
    textDate(firstDefined(record, ["completedAt", "completed_at"])) ?? now;
  let durationMs =
    maybeNumber(record, ["durationMs", "duration_ms"]) ??
    (metrics === null ? null : maybeNumber(metrics, ["durationMs", "duration_ms", "duration"]));
  if (durationMs === null) {
    const startedMs = Date.parse(startedAt);
    const completedMs = Date.parse(completedAt);
    durationMs =
      Number.isFinite(startedMs) &&
      Number.isFinite(completedMs) &&
      completedMs >= startedMs
        ? completedMs - startedMs
        : 0;
  }
  const mockedCalls =
    maybeNumber(record, ["mockedCalls", "mocked_calls"]) ??
    (metrics === null
      ? null
      : maybeNumber(metrics, ["mockedCalls", "mocked_calls"])) ??
    0;
  const violations =
    maybeNumber(record, ["violations"]) ??
    (metrics === null ? null : maybeNumber(metrics, ["violations"])) ??
    0;
  const runId = textValue(
    firstDefined(record, ["id", "runId", "run_id", "testRunId", "test_run_id"]),
  );
  const status = firstText(record, ["status", "state", "phase"]);
  const finalResult = firstText(record, ["finalResult", "final_result"]);
  const errorCode = firstText(record, ["errorCode", "error_code"]);
  const errorDetails = firstDefined(record, ["errorDetails", "error_details"]);
  const testCaseCount = maybeNumber(record, ["testCaseCount", "test_case_count"]);
  const upstreamLogs = firstDefined(record, ["logs"]);
  const logs: UnknownRecord = {
    run_id: runId,
    runId,
    test_run_id: runId,
    status,
    final_result: finalResult,
    finalResult,
    metrics,
    error_code: errorCode,
    errorCode,
    error_details: errorDetails,
    errorDetails,
    test_case_count: testCaseCount,
    testCaseCount,
  };
  if (outcome === "error") {
    const message = extractErrorMessage(record) ?? errorCode ?? "test_run_error";
    logs.error = message;
  }
  if (isRecord(upstreamLogs)) {
    Object.assign(logs, upstreamLogs);
  } else if (upstreamLogs !== undefined) {
    logs.upstream = upstreamLogs;
  }

  const mapped: ReplayStrategyExecution = {
    runnerType: "test-run",
    runner_type: "test-run",
    strategy: "test-run",
    outcome,
    assertions,
    mockedCalls,
    mocked_calls: mockedCalls,
    violations,
    durationMs,
    duration_ms: durationMs,
    startedAt,
    started_at: startedAt,
    completedAt,
    completed_at: completedAt,
    logs,
    result: record,
  };
  const errorText = extractErrorMessage(record);
  if (outcome === "error") {
    mapped.error = errorText ?? errorCode ?? "test_run_error";
  } else if (errorText !== null && hasMeaningful(firstDefined(record, ["error"]))) {
    mapped.error = errorText;
  }
  const nodeResults = firstDefined(record, [
    "nodeResults",
    "node_results",
    "nodes",
  ]);
  if (nodeResults !== undefined) {
    mapped.nodeResults = nodeResults;
    mapped.node_results = nodeResults;
    mapped.nodes = nodeResults;
  }
  const backend = firstText(record, ["backend"]);
  if (backend !== null) mapped.backend = backend;
  if (record.cleanup !== undefined) mapped.cleanup = record.cleanup;
  if (record.caps !== undefined) mapped.caps = record.caps;
  return mapped;
}

export interface TestRunErrorDetails {
  code: string;
  status: number;
  message: string;
  logs?: UnknownRecord;
}

/** Builds a 409-class/error execution with every standard assertion failed. */
export function testRunErrorExecution(
  input: Pick<ReplayStrategyInput, "startedAt"> & Record<string, unknown>,
  details: TestRunErrorDetails,
  clock: () => Date | string = () => new Date(),
): ReplayStrategyExecution {
  const completedAt = nowIso(clock);
  const startedAt = textDate(input.startedAt) ?? completedAt;
  const assertions = createDefaultAssertions().map((assertion) => ({
    ...assertion,
    passed: false,
  }));
  const status = details.status;
  const code = details.code;
  const message = details.message;
  return {
    runnerType: "test-run",
    runner_type: "test-run",
    strategy: "test-run",
    outcome: "error",
    assertions,
    mockedCalls: 0,
    mocked_calls: 0,
    violations: 0,
    durationMs: 0,
    duration_ms: 0,
    startedAt,
    started_at: startedAt,
    completedAt,
    completed_at: completedAt,
    status,
    statusCode: status,
    error_status: status,
    errorCode: code,
    error_code: code,
    error: message,
    logs: {
      runner_type: "test-run",
      error: message,
      error_code: code,
      errorCode: code,
      status,
      status_code: status,
      error_status: status,
      ...(details.logs ?? {}),
    },
  };
}
