/**
 * Replay report shaping (issue #97): outcome precedence, tolerant report
 * builder accepting camel/snake aliases, and redacted log serialization.
 * Framework-, SQL-, and filesystem-free.
 */
import { redactJson, redactText } from "../security/redact.js";
import {
  evaluateReplayAssertions,
  normalizeReplayAssertions,
  type ReplayAssertion,
} from "./assertions.js";

export const REPLAY_OUTCOMES = ["passed", "failed", "error"] as const;

export type ReplayOutcome = (typeof REPLAY_OUTCOMES)[number];

type UnknownRecord = Record<string, unknown>;

export interface ReplayReportInput {
  outcome?: unknown;
  assertions?: unknown;
  mockedCalls?: unknown;
  mocked_calls?: unknown;
  violations?: unknown;
  durationMs?: unknown;
  duration_ms?: unknown;
  startedAt?: unknown;
  started_at?: unknown;
  completedAt?: unknown;
  completed_at?: unknown;
  logsObjectKey?: unknown;
  logs_object_key?: unknown;
  runnerType?: unknown;
  runner_type?: unknown;
  strategy?: unknown;
  error?: unknown;
  logs?: unknown;
  result?: unknown;
  [key: string]: unknown;
}

export interface ReplayReport {
  runnerType: string;
  runner_type: string;
  outcome: ReplayOutcome;
  assertions: ReplayAssertion[];
  failedAssertions: string[];
  failed_assertions: string[];
  mockedCalls: number;
  mocked_calls: number;
  violations: number;
  durationMs: number;
  duration_ms: number;
  startedAt: string;
  started_at: string;
  completedAt: string;
  completed_at: string;
  logsObjectKey: string | null;
  logs_object_key: string | null;
  error: string | null;
  logs?: unknown;
  nodeResults?: unknown;
  node_results?: unknown;
  nodes?: unknown;
  backend?: string | null;
  cleanup?: unknown;
  caps?: unknown;
}

export interface ReplayReportOptions {
  now?: () => Date | string;
  startedAt?: string | null;
  completedAt?: string | null;
  logsObjectKey?: string | null;
  runnerType?: string | null;
}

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

function nowIso(options: ReplayReportOptions): string {
  const value = options.now?.() ?? new Date();
  if (value instanceof Date) return value.toISOString();
  return toIsoOrNull(value) ?? new Date().toISOString();
}

function toIsoOrNull(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = new Date(trimmed);
  if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
  return trimmed;
}

function nonNegativeInt(value: unknown, fallback = 0): number {
  if (value === undefined || value === null || value === "") return fallback;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.round(numeric));
}

function errorText(value: unknown): string | null {
  if (value instanceof Error) return value.message.trim() === "" ? null : value.message;
  if (typeof value === "string") return value.trim() === "" ? null : value;
  if (isRecord(value)) {
    const message = value.message;
    if (typeof message === "string" && message.trim() !== "") return message;
    const code = value.code;
    if (typeof code === "string" && code.trim() !== "") return code;
  }
  return null;
}

export function isReplayOutcome(value: unknown): value is ReplayOutcome {
  return value === "passed" || value === "failed" || value === "error";
}

/** Maps common outcome aliases (`ok`, `pass`, `failure`) to canonical values. */
export function normalizeReplayOutcome(value: unknown): ReplayOutcome | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["passed", "pass", "ok", "success", "succeeded", "true"].includes(key)) {
    return "passed";
  }
  if (["failed", "fail", "failure", "false"].includes(key)) return "failed";
  if (["error", "errored", "exception", "errored_out"].includes(key)) return "error";
  return null;
}

/**
 * Outcome precedence: explicit error/error text wins, then explicit failed
 * (a runner-reported failure cannot be masked by passing assertions), then any
 * failed assertion, then nonzero violations (unmatched proxy calls fail a
 * replay regardless of assertions), then explicit outcome/default passed.
 */
export function deriveReplayOutcome(
  input: ReplayReportInput | unknown,
  error?: unknown,
): ReplayOutcome {
  const record: UnknownRecord = Array.isArray(input)
    ? { assertions: input, error }
    : isRecord(input)
      ? error === undefined
        ? input
        : { ...input, error }
      : error === undefined
        ? {}
        : { error };
  const explicitOutcome = normalizeReplayOutcome(
    firstDefined(record, ["outcome"]),
  );
  const explicitError = errorText(
    firstDefined(record, ["error", "error_message", "errorMessage"]),
  );
  if (explicitOutcome === "error" || explicitError !== null) return "error";
  if (explicitOutcome === "failed") return "failed";
  const assertions = normalizeReplayAssertions(
    firstDefined(record, ["assertions"]),
  );
  if (assertions.some((assertion) => !assertion.passed)) return "failed";
  if ((firstNumber(record, ["violations"]) ?? 0) > 0) return "failed";
  if (explicitOutcome === "passed") return "passed";
  return "passed";
}

function firstNumber(record: UnknownRecord, keys: readonly string[]): number | null {
  const value = firstDefined(record, keys);
  if (value === undefined || value === null || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.round(numeric)) : null;
}

function firstText(record: UnknownRecord, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

/** Builds a canonical report with both camelCase and snake_case aliases. */
export function buildReplayReport(
  input: ReplayReportInput | unknown,
  options: ReplayReportOptions = {},
): ReplayReport {
  const record: UnknownRecord = isRecord(input) ? input : {};
  const evaluation = evaluateReplayAssertions(
    firstDefined(record, ["assertions"]),
  );
  const redactedAssertions = redactJson(evaluation.assertions);
  const assertions: ReplayAssertion[] = Array.isArray(redactedAssertions)
    ? (redactedAssertions as ReplayAssertion[])
    : [];
  const failedNames = assertions
    .filter((assertion) => !assertion.passed)
    .map((assertion) => assertion.name);
  const outcome = deriveReplayOutcome(record);
  const now = nowIso(options);
  const rawRunnerType =
    firstText(record, ["runnerType", "runner_type", "strategy"]) ??
    options.runnerType ??
    "runner";
  const runnerType = redactText(rawRunnerType);
  const startedAt = redactText(
    toIsoOrNull(firstDefined(record, ["startedAt", "started_at"])) ??
      toIsoOrNull(options.startedAt) ??
      now,
  );
  const completedAt = redactText(
    toIsoOrNull(firstDefined(record, ["completedAt", "completed_at"])) ??
      toIsoOrNull(options.completedAt) ??
      now,
  );
  const mockedCalls =
    firstNumber(record, ["mockedCalls", "mocked_calls"]) ?? 0;
  const violations = firstNumber(record, ["violations"]) ?? 0;
  const durationMs = firstNumber(record, ["durationMs", "duration_ms"]) ?? 0;
  const rawLogsObjectKey =
    firstText(record, ["logsObjectKey", "logs_object_key"]) ??
    options.logsObjectKey ??
    null;
  const logsObjectKey =
    rawLogsObjectKey === null ? null : redactText(rawLogsObjectKey);
  const logsValue = firstDefined(record, ["logs"]);
  const logs = logsValue === undefined ? undefined : redactJson(logsValue);
  const rawError = errorText(
    firstDefined(record, ["error", "error_message", "errorMessage"]),
  );
  const redactedError = rawError === null ? null : redactText(rawError);
  const error =
    redactedError === null || redactedError.trim() === "" ? null : redactedError;
  const report: ReplayReport = {
    runnerType,
    runner_type: runnerType,
    outcome,
    assertions,
    failedAssertions: failedNames,
    failed_assertions: failedNames,
    mockedCalls,
    mocked_calls: mockedCalls,
    violations,
    durationMs,
    duration_ms: durationMs,
    startedAt,
    started_at: startedAt,
    completedAt,
    completed_at: completedAt,
    logsObjectKey,
    logs_object_key: logsObjectKey,
    error,
  };
  if (logs !== undefined) report.logs = logs;
  const nodeResults = firstDefined(record, ["nodeResults", "node_results", "nodes"]);
  if (nodeResults !== undefined) {
    const redactedNodes = redactJson(nodeResults);
    report.nodeResults = redactedNodes;
    report.node_results = redactedNodes;
    report.nodes = redactedNodes;
  }
  const rawBackend = firstText(record, ["backend"]);
  if (rawBackend !== null) report.backend = redactText(rawBackend);
  if (record.cleanup !== undefined) report.cleanup = redactJson(record.cleanup);
  if (record.caps !== undefined) report.caps = redactJson(record.caps);
  return redactJson(report) as ReplayReport;
}

export interface ReplayLogContext {
  replayId?: string;
  tenantId?: string;
  patchId?: string | null;
  failureId?: string | null;
  [key: string]: unknown;
}

/** Builds the redacted JSON log payload stored as the replay logs artifact. */
export function serializeReplayLogs(
  report: ReplayReport | ReplayReportInput,
  context: ReplayLogContext = {},
): string {
  const base = isRecord(report) ? report : {};
  const document: UnknownRecord = {
    replay_id: context.replayId ?? base.replayId ?? base.replay_id ?? null,
    tenant_id: context.tenantId ?? base.tenantId ?? base.tenant_id ?? null,
    patch_id: context.patchId ?? base.patchId ?? base.patch_id ?? null,
    failure_id: context.failureId ?? base.failureId ?? base.failure_id ?? null,
    runner_type: base.runner_type ?? base.runnerType ?? "runner",
    outcome: base.outcome ?? null,
    assertions: base.assertions ?? [],
    failed_assertions: base.failed_assertions ?? base.failedAssertions ?? [],
    mocked_calls: base.mocked_calls ?? base.mockedCalls ?? 0,
    violations: base.violations ?? 0,
    duration_ms: base.duration_ms ?? base.durationMs ?? 0,
    started_at: base.started_at ?? base.startedAt ?? null,
    completed_at: base.completed_at ?? base.completedAt ?? null,
    error: base.error ?? null,
    node_results: base.node_results ?? base.nodeResults ?? [],
    backend: base.backend ?? null,
    cleanup: base.cleanup ?? null,
    logs: base.logs ?? null,
  };
  for (const [key, value] of Object.entries(context)) {
    if (value !== undefined && !(key in document)) document[key] = value;
  }
  return JSON.stringify(redactJson(document) ?? {});
}
