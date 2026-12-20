/**
 * Runner report shaping (issue #99): re-exports assertion evaluation from
 * `assertions.ts`, redacts report/log values, and owns outcome precedence,
 * camel/snake aliases, cleanup metadata, and serialization. Pure module.
 */
import { evaluateRunnerAssertions, normalizeNodeResult } from "./assertions.js";

export {
  RUNNER_ASSERTION_TYPES,
  evaluateRunnerAssertions,
  normalizeAssertionType,
  normalizeNodeResult,
  type AssertionEvaluationInput,
  type NodeResult,
  type RunnerAssertion,
} from "./assertions.js";

type UnknownRecord = Record<string, unknown>;

const SECRET_KEY = /(^|_)(password|passwd|pwd|secret|token|authorization|api_?key|private_?key)(_|$)/;

function normalizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

function redactText(value: string): string {
  return value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\b(?:sk|ghp|gho|xox[baprs])[-_][A-Za-z0-9_-]{8,}/g, "[REDACTED]")
    .replace(/\b(password|token|secret|api[_-]?key)\s*[:=]\s*\S+/gi, "$1=[REDACTED]");
}

export function redactRunnerValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return redactText(value);
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((entry) => redactRunnerValue(entry, seen));
    const copy: UnknownRecord = {};
    for (const [key, entry] of Object.entries(value as UnknownRecord)) {
      const normalized = normalizeKey(key);
      if (normalized === "credentials" || normalized === "credential") continue;
      if (SECRET_KEY.test(normalized)) {
        copy[key] = "[REDACTED]";
        continue;
      }
      copy[key] = redactRunnerValue(entry, seen);
    }
    return copy;
  } finally {
    seen.delete(value);
  }
}

export interface BuildRunnerReportInput {
  jobId?: string;
  replayId?: string | null;
  tenantId?: string | null;
  patchId?: string | null;
  failureId?: string | null;
  runnerType?: string;
  backend?: string;
  nodeResults?: unknown[];
  logs?: unknown;
  mockedCalls?: number;
  violations?: number;
  calls?: unknown[];
  violationRecords?: unknown[];
  assertions?: unknown[];
  durationMs?: number;
  startedAt?: string;
  completedAt?: string;
  limits?: UnknownRecord;
  caps?: UnknownRecord;
  cleanup?: UnknownRecord;
  output?: unknown;
  failingNode?: string | null;
  error?: string | null;
  timedOut?: boolean;
  workflowFailed?: boolean;
}

export function buildRunnerReport(input: BuildRunnerReportInput): UnknownRecord {
  const nodeResults = (Array.isArray(input.nodeResults) ? input.nodeResults : [])
    .map((result, index) => normalizeNodeResult(result, index));
  const violations = Math.max(0, Math.trunc(Number(input.violations ?? 0)));
  const mockedCalls = Math.max(0, Math.trunc(Number(input.mockedCalls ?? 0)));
  const timedOut = input.timedOut === true;
  const rawError =
    typeof input.error === "string" && input.error.trim() !== ""
      ? redactText(input.error)
      : timedOut
        ? "runner_timeout"
        : null;
  const evaluatedAssertions = evaluateRunnerAssertions({
    assertions: input.assertions,
    nodeResults,
    violations,
    mockedCalls,
    calls: input.calls,
    durationMs: input.durationMs,
    timedOut,
    workflowFailed: input.workflowFailed,
    output: input.output,
    failingNode: input.failingNode ?? null,
    limits: input.limits,
    error: rawError,
  });
  const assertions = redactRunnerValue(
    evaluatedAssertions,
  ) as typeof evaluatedAssertions;
  const failedAssertions = assertions
    .filter((assertion) => !assertion.passed)
    .map((assertion) => assertion.name);
  let outcome: "passed" | "failed" | "error";
  if (rawError !== null) outcome = "error";
  else if (violations > 0 || failedAssertions.length > 0 || input.workflowFailed === true) {
    outcome = "failed";
  } else outcome = "passed";
  const redactedNodes = redactRunnerValue(nodeResults);
  const redactedLogs = redactRunnerValue(
    input.logs ?? {
      node_results: nodeResults,
      violations: input.violationRecords ?? [],
      backend: input.backend ?? null,
    },
  );
  const runnerType = input.runnerType ?? "runner";
  const durationMs = Math.max(0, Math.round(Number(input.durationMs ?? 0)));
  const report: UnknownRecord = {
    runnerType,
    runner_type: runnerType,
    jobId: input.jobId ?? null,
    job_id: input.jobId ?? null,
    replayId: input.replayId ?? null,
    replay_id: input.replayId ?? null,
    tenantId: input.tenantId ?? null,
    tenant_id: input.tenantId ?? null,
    patchId: input.patchId ?? null,
    patch_id: input.patchId ?? null,
    failureId: input.failureId ?? null,
    failure_id: input.failureId ?? null,
    outcome,
    assertions,
    failedAssertions,
    failed_assertions: failedAssertions,
    nodeResults: redactedNodes,
    node_results: redactedNodes,
    nodes: redactedNodes,
    mockedCalls,
    mocked_calls: mockedCalls,
    violations,
    durationMs,
    duration_ms: durationMs,
    startedAt: input.startedAt ?? null,
    started_at: input.startedAt ?? null,
    completedAt: input.completedAt ?? null,
    completed_at: input.completedAt ?? null,
    error: rawError,
    timedOut: timedOut,
    timed_out: timedOut,
    backend: input.backend ?? null,
    cleanup: input.cleanup ?? null,
    caps: input.caps ?? input.limits ?? null,
    logs: redactedLogs,
  };
  if (input.output !== undefined) report.output = redactRunnerValue(input.output);
  if (Array.isArray(input.violationRecords)) {
    report.violationRecords = redactRunnerValue(input.violationRecords);
    report.violation_records = report.violationRecords;
  }
  return report;
}

export function serializeRunnerReport(report: UnknownRecord): string {
  return JSON.stringify(report);
}
