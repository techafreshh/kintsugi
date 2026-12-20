/**
 * Runner report shaping (issue #99): standard assertion evaluation, outcome
 * precedence, camel/snake aliases, node-level results, cleanup metadata, and
 * redacted logs. Pure module with no network or filesystem imports.
 */
type UnknownRecord = Record<string, unknown>;

export const RUNNER_ASSERTION_TYPES = [
  "failing_node_succeeds",
  "zero_live_outbound_calls",
  "expected_downstream_call_counts",
  "output_shape",
  "timeout",
] as const;

export interface RunnerAssertion {
  name: string;
  type: string;
  passed: boolean;
  expected?: unknown;
  actual?: unknown;
  message?: string | null;
  [key: string]: unknown;
}

export interface NodeResult {
  name: string;
  node: string;
  type: string;
  status: string;
  ok: boolean;
  passed: boolean;
  error: string | null;
  output?: unknown;
  input?: unknown;
  durationMs?: number;
  [key: string]: unknown;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function keyOf(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function normalizeAssertionType(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const compact = keyOf(value).replace(/_/g, "");
  const map: Record<string, string> = {
    failingnodesucceeds: "failing_node_succeeds",
    zeroliveoutboundcalls: "zero_live_outbound_calls",
    expecteddownstreamcallcounts: "expected_downstream_call_counts",
    outputshape: "output_shape",
    timeout: "timeout",
  };
  return map[compact] ?? null;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

function shapeMatches(actual: unknown, expected: unknown): boolean {
  if (expected === null || expected === undefined) return true;
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return false;
    if (actual.length < expected.length) return false;
    return expected.every((entry, index) => shapeMatches(actual[index], entry));
  }
  if (isRecord(expected)) {
    if (!isRecord(actual)) return false;
    return Object.entries(expected).every(([key, value]) =>
      shapeMatches(actual[key], value),
    );
  }
  return deepEqual(actual, expected);
}

function nodeFailed(result: UnknownRecord): boolean {
  const status = String(result.status ?? "").toLowerCase();
  if (["error", "failed", "failure"].includes(status)) return true;
  if (result.ok === false || result.passed === false) return true;
  return typeof result.error === "string" && result.error.trim() !== "";
}

export function normalizeNodeResult(value: unknown, index = 0): NodeResult {
  const record = isRecord(value) ? value : {};
  const name =
    String(record.name ?? record.node ?? record.nodeName ?? `node_${index + 1}`);
  const status = String(
    record.status ?? (nodeFailed(record) ? "error" : "success"),
  );
  const failed = nodeFailed({ ...record, status });
  const error =
    typeof record.error === "string" && record.error.trim() !== ""
      ? record.error
      : record.error === null || record.error === undefined
        ? null
        : String(record.error);
  const normalized: NodeResult = {
    ...record,
    name,
    node: String(record.node ?? name),
    type: String(record.type ?? "unknown"),
    status: failed ? "error" : status === "error" ? "error" : status || "success",
    ok: !failed,
    passed: !failed,
    error: error ?? (failed ? "node_failed" : null),
  };
  if (record.output === undefined && record.outputJson !== undefined) {
    normalized.output = record.outputJson;
  }
  if (typeof record.durationMs === "number") normalized.durationMs = record.durationMs;
  return normalized;
}

function normalizeSuppliedAssertions(input: unknown): UnknownRecord[] {
  if (Array.isArray(input)) return input.filter(isRecord);
  if (isRecord(input)) return [input];
  return [];
}

function callMatchesExpected(call: UnknownRecord, expectedKey: string): boolean {
  const method = String(call.method ?? "").toUpperCase();
  const url = String(call.url ?? call.uri ?? "");
  const key = String(call.key ?? "");
  return (
    url === expectedKey ||
    key === expectedKey ||
    `${method}:${url}` === expectedKey.toUpperCase() ||
    `${method}:${url}` === expectedKey
  );
}

function actualCallCount(
  expectedKey: string,
  calls: UnknownRecord[],
  mockedCalls: number,
): number {
  if (!expectedKey.includes("://") && !expectedKey.includes(":") && expectedKey !== "") {
    const numeric = Number(expectedKey);
    if (Number.isFinite(numeric)) return mockedCalls;
  }
  const matched = calls.filter(
    (call) => call.matched !== false && callMatchesExpected(call, expectedKey),
  );
  if (matched.length > 0) return matched.length;
  return mockedCalls;
}

export interface AssertionEvaluationInput {
  assertions?: unknown[];
  nodeResults?: unknown[];
  violations?: number;
  mockedCalls?: number;
  calls?: unknown[];
  durationMs?: number;
  timedOut?: boolean;
  workflowFailed?: boolean;
  output?: unknown;
  failingNode?: string | null;
  limits?: { timeoutMs?: number; timeout_ms?: number; [key: string]: unknown };
  error?: string | null;
}

function evaluateOne(
  assertion: RunnerAssertion,
  input: AssertionEvaluationInput,
  nodeResults: NodeResult[],
  calls: UnknownRecord[],
): RunnerAssertion {
  const type = normalizeAssertionType(assertion.type) ?? normalizeAssertionType(assertion.name);
  const violations = Math.max(0, Number(input.violations ?? 0));
  const mockedCalls = Math.max(0, Number(input.mockedCalls ?? 0));
  const timedOut = input.timedOut === true;
  const workflowFailed =
    input.workflowFailed === true ||
    nodeResults.some((result) => nodeFailed(result));
  const errorPresent =
    typeof input.error === "string" && input.error.trim() !== "";
  let passed = false;
  let actual: unknown;
  let message: string | null = assertion.message ?? null;
  if (type === "failing_node_succeeds") {
    const expectedFailing = input.failingNode ?? null;
    const target = expectedFailing !== null
      ? nodeResults.find((result) => result.name === expectedFailing)
      : null;
    if (expectedFailing !== null && target !== undefined && target !== null) {
      passed = !nodeFailed(target) && !timedOut && !errorPresent;
    } else {
      passed = !workflowFailed && !timedOut && !errorPresent;
    }
    actual = passed;
    if (!passed && message === null) {
      const failedNode = nodeResults.find((result) => nodeFailed(result));
      message = failedNode !== undefined
        ? `node ${failedNode.name} failed`
        : timedOut
          ? "execution timed out"
          : "workflow execution failed";
    }
  } else if (type === "zero_live_outbound_calls") {
    passed = violations === 0 && !errorPresent;
    actual = violations;
    if (!passed && message === null) {
      message = `unmatched outbound requests: ${violations}`;
    }
  } else if (type === "expected_downstream_call_counts") {
    const expected = assertion.expected;
    if (isRecord(expected) && Object.keys(expected).length > 0) {
      const mismatches: UnknownRecord = {};
      passed = true;
      for (const [key, expectedValue] of Object.entries(expected)) {
        const expectedCount = Number(expectedValue);
        const actualCount = actualCallCount(key, calls, mockedCalls);
        mismatches[key] = actualCount;
        if (!Number.isFinite(expectedCount) || actualCount !== expectedCount) {
          passed = false;
        }
      }
      actual = mismatches;
    } else if (typeof expected === "number" && Number.isFinite(expected)) {
      actual = mockedCalls;
      passed = mockedCalls === expected;
    } else {
      actual = mockedCalls;
      passed = violations === 0 && !errorPresent;
    }
  } else if (type === "output_shape") {
    const expected = assertion.expected;
    if (expected === undefined || expected === null) {
      passed = !workflowFailed && !timedOut && !errorPresent;
    } else {
      passed = shapeMatches(input.output, expected);
    }
    actual = input.output;
  } else if (type === "timeout") {
    const limit =
      Number(input.limits?.timeoutMs ?? input.limits?.timeout_ms) ||
      Number(assertion.expected) ||
      30_000;
    const duration = Math.max(0, Number(input.durationMs ?? 0));
    passed = !timedOut && duration <= Math.max(1, limit) && !errorPresent;
    actual = duration;
    if (!passed && message === null) {
      message = timedOut ? "execution timed out" : `duration ${duration}ms exceeded ${limit}ms`;
    }
  } else {
    passed = typeof assertion.passed === "boolean"
      ? assertion.passed && !errorPresent && !timedOut
      : !workflowFailed && !timedOut && !errorPresent;
  }
  return {
    ...assertion,
    type: type ?? assertion.type,
    passed,
    ...(actual !== undefined ? { actual } : {}),
    ...(message !== null ? { message } : {}),
  };
}

export function evaluateRunnerAssertions(
  input: AssertionEvaluationInput,
): RunnerAssertion[] {
  const nodeResults = (Array.isArray(input.nodeResults) ? input.nodeResults : [])
    .map((result, index) => normalizeNodeResult(result, index));
  const calls = (Array.isArray(input.calls) ? input.calls : []).filter(isRecord);
  const supplied = normalizeSuppliedAssertions(input.assertions);
  const entries: RunnerAssertion[] = [];
  if (supplied.length === 0) {
    for (const name of RUNNER_ASSERTION_TYPES) {
      entries.push({ name, type: name, passed: false });
    }
  } else {
    supplied.forEach((raw, index) => {
      const name = String(raw.name ?? raw.type ?? raw.assertion ?? `assertion_${index + 1}`);
      const type = normalizeAssertionType(raw.type) ??
        normalizeAssertionType(name) ??
        String(raw.type ?? raw.assertion ?? name);
      const entry: RunnerAssertion = {
        ...raw,
        name,
        type,
        passed: raw.passed === true,
      };
      if (raw.expected !== undefined) entry.expected = raw.expected;
      entries.push(entry);
    });
  }
  return entries.map((entry) => evaluateOne(entry, input, nodeResults, calls));
}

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
  const assertions = evaluateRunnerAssertions({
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
