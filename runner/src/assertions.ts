/**
 * Runner assertion evaluation (issue #99): standard assertion descriptors,
 * node-result normalization, pending default evaluation, expected call-count
 * matching, and per-assertion evaluation. Pure module with no I/O.
 */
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

type UnknownRecord = Record<string, unknown>;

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
  let entries: unknown[];
  if (Array.isArray(input)) {
    entries = input;
  } else if (isRecord(input)) {
    entries = [input];
  } else if (typeof input === "string" && input.trim() !== "") {
    try {
      const parsed = JSON.parse(input) as unknown;
      entries = Array.isArray(parsed) ? parsed : isRecord(parsed) ? [parsed] : [];
    } catch {
      return [];
    }
  } else {
    return [];
  }
  const normalized: UnknownRecord[] = [];
  for (const entry of entries) {
    if (typeof entry === "string") {
      const name = entry.trim();
      if (name === "") continue;
      normalized.push({ name, type: normalizeAssertionType(name) ?? name, passed: true });
    } else if (isRecord(entry)) {
      normalized.push(entry);
    }
  }
  return normalized;
}

function callMatchesExpected(call: UnknownRecord, expectedKey: string): boolean {
  const method = String(call.method ?? "").toUpperCase();
  const url = String(call.url ?? call.uri ?? "");
  const key = String(call.key ?? "");
  const combined = `${method}:${url}`;
  return (
    url === expectedKey ||
    key === expectedKey ||
    combined === expectedKey ||
    combined.toUpperCase() === expectedKey.toUpperCase()
  );
}

function actualCallCount(
  expectedKey: string,
  calls: UnknownRecord[],
  mockedCalls: number,
): number {
  if (expectedKey !== "" && !expectedKey.includes("://") && !expectedKey.includes(":")) {
    const numeric = Number(expectedKey);
    if (Number.isFinite(numeric)) return mockedCalls;
  }
  return calls.filter(
    (call) => call.matched !== false && callMatchesExpected(call, expectedKey),
  ).length;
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
