/**
 * Pure n8n evaluation test-run report mapping (issue #100): shapes terminal
 * test-run records into the standard replay execution with five standard
 * assertions, timings, logs, and explicit 409-class error results. No I/O,
 * framework, or HTTP imports.
 */
import {
  createDefaultAssertions,
  normalizeAssertionType,
  normalizeReplayAssertions,
  type ReplayAssertion,
} from "./assertions.js";
import {
  deriveTestRunOutcome,
  firstDefined,
  firstText,
  hasMeaningful,
  isRecord,
  maybeNumber,
  nestedResultRecord,
  normalizeTestRunRecord,
  textValue,
  type UnknownRecord,
} from "./test-run-normalize.js";
import type {
  ReplayStrategyExecution,
  ReplayStrategyInput,
} from "./strategy.js";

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
  const resultRecord = nestedResultRecord(record);
  const explicitAssertions = normalizeReplayAssertions(
    firstDefined(record, ["assertions"]) ??
      (resultRecord === null
        ? undefined
        : firstDefined(resultRecord, ["assertions"])),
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
