/**
 * Tolerant runner job normalization/validation (issue #99): accepts
 * camel/snake aliases, unwraps envelopes, defaults empty workflows, and
 * rejects malformed input before any sandbox starts.
 */
type UnknownRecord = Record<string, unknown>;

export class RunnerJobError extends Error {
  readonly status = 400;
  readonly reason: string;

  constructor(message: string, reason = "invalid_job") {
    super(message);
    this.name = "RunnerJobError";
    this.reason = reason;
  }
}

export interface NormalizedRunnerJob {
  jobId: string;
  replayId: string | null;
  tenantId: string | null;
  patchId: string | null;
  failureId: string | null;
  runnerType: string;
  workflow: UnknownRecord;
  payload: unknown;
  cassette: unknown;
  assertions: unknown[];
  limits: UnknownRecord | undefined;
  failingNode: string | null;
  raw: UnknownRecord;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstDefined(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) return record[key];
  }
  return undefined;
}

function text(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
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

function normalizeWorkflow(raw: unknown): UnknownRecord {
  let value = parseMaybeJson(raw);
  for (let depth = 0; depth < 4; depth += 1) {
    if (!isRecord(value)) break;
    const nested = firstDefined(value, [
      "patchedWorkflow",
      "patched_workflow",
      "workflow",
      "workflowJson",
      "workflow_json",
      "workflowData",
    ]);
    if (nested === undefined) break;
    const parsed = parseMaybeJson(nested);
    if (parsed === value) break;
    value = parsed;
  }
  if (value === undefined || value === null) {
    return { nodes: [], connections: {} };
  }
  if (Array.isArray(value)) {
    return { nodes: value, connections: {} };
  }
  if (!isRecord(value)) {
    throw new RunnerJobError("job workflow must be an object", "invalid_workflow");
  }
  let nodes: unknown[];
  if (Array.isArray(value.nodes)) {
    nodes = value.nodes;
  } else if (isRecord(value.nodes)) {
    nodes = Object.entries(value.nodes).map(([name, entry]) =>
      isRecord(entry) ? { name, ...entry } : entry,
    );
  } else if (value.nodes === undefined) {
    nodes = [];
  } else {
    throw new RunnerJobError("job workflow nodes must be an array or object", "invalid_workflow");
  }
  const normalizedNodes = nodes.filter(isRecord).map((node, index) => ({
    ...node,
    name: text(node.name) ?? text(node.id) ?? `Node ${index + 1}`,
    type: text(node.type) ?? "n8n-nodes-base.noOp",
  }));
  const connections = isRecord(value.connections) ? { ...value.connections } : {};
  return { ...value, nodes: normalizedNodes, connections };
}

function normalizeAssertions(raw: unknown): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (Array.isArray(raw)) return raw;
  if (isRecord(raw)) return [raw];
  if (typeof raw === "string" && raw.trim() !== "") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed;
      if (isRecord(parsed)) return [parsed];
    } catch {
      return [];
    }
  }
  throw new RunnerJobError("job assertions must be an array or object", "invalid_assertions");
}

function collectLimits(record: UnknownRecord): UnknownRecord | undefined {
  const limits: UnknownRecord = {};
  for (const key of ["limits", "caps", "resources", "quota", "quotas"]) {
    const value = record[key];
    if (isRecord(value)) Object.assign(limits, value);
  }
  const topLevelKeys = [
    "timeoutMs",
    "timeout_ms",
    "timeout",
    "cpuLimit",
    "cpu_limit",
    "cpus",
    "cpu",
    "memoryMb",
    "memory_mb",
    "memory",
    "pidsLimit",
    "pids_limit",
    "pids",
  ];
  for (const key of topLevelKeys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined && limits[key] === undefined) {
      limits[key] = record[key];
    }
  }
  return Object.keys(limits).length === 0 ? undefined : limits;
}

/** Normalizes/validates one raw runner job or throws `RunnerJobError` (HTTP 400). */
export function normalizeRunnerJob(input: unknown): NormalizedRunnerJob {
  let source = input;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source) as unknown;
    } catch {
      throw new RunnerJobError("job body must be valid JSON", "invalid_json");
    }
  }
  if (!isRecord(source)) {
    throw new RunnerJobError("job must be an object", "invalid_job");
  }
  if (isRecord(source.job)) {
    const wrapperKeys = new Set(["job", "token", "jobToken", "job_token"]);
    const base: UnknownRecord = { ...source.job };
    for (const [key, value] of Object.entries(source)) {
      if (wrapperKeys.has(key) || key in base) continue;
      if (value !== undefined) base[key] = value;
    }
    source = base;
  }
  const record = source as UnknownRecord;
  const rawWorkflow = firstDefined(record, [
    "workflow",
    "patchedWorkflow",
    "patched_workflow",
    "workflowJson",
    "workflow_json",
  ]);
  const workflow = normalizeWorkflow(rawWorkflow);
  const payload =
    firstDefined(record, [
      "payload",
      "triggerPayload",
      "trigger_payload",
      "capturedPayload",
      "captured_payload",
      "input",
    ]) ?? {};
  const rawCassette = firstDefined(record, [
    "cassette",
    "cassettes",
    "recorded",
    "recordedResponses",
    "recorded_responses",
    "recordedExchanges",
    "recorded_exchanges",
    "exchanges",
    "entries",
    "mockResponses",
    "mock_responses",
  ]);
  let cassette: unknown = rawCassette ?? [];
  if (typeof cassette === "string") {
    const parsed = parseMaybeJson(cassette);
    if (parsed === cassette && cassette.trim() !== "") {
      throw new RunnerJobError("job cassette must be JSON data", "invalid_cassette");
    }
    cassette = parsed;
  }
  const assertions = normalizeAssertions(firstDefined(record, ["assertions", "expectations"]));
  const jobId =
    text(firstDefined(record, ["jobId", "job_id", "id"])) ??
    text(firstDefined(record, ["replayId", "replay_id"])) ??
    "anonymous";
  const replayId = text(firstDefined(record, ["replayId", "replay_id"]));
  const tenantId = text(firstDefined(record, ["tenantId", "tenant_id"]));
  const patchId = text(firstDefined(record, ["patchId", "patch_id"]));
  const failureId = text(firstDefined(record, ["failureId", "failure_id"]));
  const runnerType =
    text(firstDefined(record, ["runnerType", "runner_type", "strategy"])) ?? "runner";
  const failingNode = text(firstDefined(record, ["failingNode", "failing_node"]));
  return {
    jobId,
    replayId,
    tenantId,
    patchId,
    failureId,
    runnerType,
    workflow,
    payload,
    cassette,
    assertions,
    limits: collectLimits(record),
    failingNode,
    raw: record,
  };
}

export const parseRunnerJob = normalizeRunnerJob;
export const validateRunnerJob = normalizeRunnerJob;
