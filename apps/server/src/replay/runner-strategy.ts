/**
 * Runner-backed replay strategy (issue #99): resolves the patched workflow,
 * captured payload, execution cassette, and assertions from the patch context
 * and artifact reader, dispatches one signed job to the customer runner, and
 * maps its report into the existing replay strategy/report pipeline.
 */
import { normalizeReplayAssertions } from "./assertions.js";
import { buildCassetteFromExecution } from "./cassettes.js";
import type {
  ReplayStrategy,
  ReplayStrategyExecution,
  ReplayStrategyInput,
  ReplayStrategyPort,
} from "./strategy.js";
import type { ReplayArtifactReader } from "./types.js";

type UnknownRecord = Record<string, unknown>;

export interface RunnerStrategyClient {
  run?(job: UnknownRecord, options?: unknown): Promise<unknown>;
  execute?(job: UnknownRecord, options?: unknown): Promise<unknown>;
  runJob?(job: UnknownRecord, options?: unknown): Promise<unknown>;
  submit?(job: UnknownRecord, options?: unknown): Promise<unknown>;
  postJob?(job: UnknownRecord, options?: unknown): Promise<unknown>;
}

export interface RunnerStrategyOptions {
  client: RunnerStrategyClient;
  artifactReader?: ReplayArtifactReader;
  name?: string;
  limits?: unknown;
  now?: () => Date | string;
}

const STRATEGY_NAMES: readonly ReplayStrategy[] = ["runner", "test-run", "retry"];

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
    if (Object.hasOwn(record, key) && record[key] !== undefined) return record[key];
  }
  return undefined;
}

function numberValue(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.round(numeric));
}

function textValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function nowIso(clock: () => Date | string): string {
  const value = clock();
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isFinite(parsed.getTime())
    ? parsed.toISOString()
    : new Date().toISOString();
}

function workflowFromPatch(patch: unknown): unknown {
  const parsed = parseMaybeJson(patch);
  if (!isRecord(parsed)) return undefined;
  const candidate = firstDefined(parsed, [
    "patchedWorkflow",
    "patched_workflow",
    "workflow",
    "workflowJson",
    "workflow_json",
  ]);
  if (candidate === undefined) return undefined;
  const resolved = parseMaybeJson(candidate);
  if (isRecord(resolved) && isRecord(resolved.patched_workflow)) {
    return resolved.patched_workflow;
  }
  if (isRecord(resolved) && isRecord(resolved.patchedWorkflow)) {
    return resolved.patchedWorkflow;
  }
  return resolved;
}

function workflowFromDocument(value: unknown): unknown {
  const parsed = parseMaybeJson(value);
  if (!isRecord(parsed)) return parsed;
  if (isRecord(parsed.patched_workflow)) return parsed.patched_workflow;
  if (isRecord(parsed.patchedWorkflow)) return parsed.patchedWorkflow;
  if (isRecord(parsed.workflow)) return parsed.workflow;
  if (isRecord(parsed.workflowData)) return parsed.workflowData;
  if (Array.isArray(parsed.nodes) && isRecord(parsed.connections)) return parsed;
  if (isRecord(parsed.execution)) {
    const nested = parsed.execution;
    if (isRecord(nested.workflow)) return nested.workflow;
    if (isRecord(nested.workflowData)) return nested.workflowData;
  }
  return undefined;
}

function payloadFromDocument(value: unknown): unknown {
  const parsed = parseMaybeJson(value);
  if (isRecord(parsed)) {
    if (Object.hasOwn(parsed, "payload")) return parsed.payload;
    if (Object.hasOwn(parsed, "triggerPayload")) return parsed.triggerPayload;
  }
  return parsed;
}

function hasUsablePayload(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (isRecord(value) && Object.keys(value).length === 0) return false;
  if (typeof value === "string") return value.trim() !== "";
  return true;
}

function failingNodeFromRecord(record: UnknownRecord): string | null {
  for (const key of ["failingNode", "failing_node"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
    if (isRecord(value) && typeof value.name === "string" && value.name.trim() !== "") {
      return value.name.trim();
    }
  }
  return null;
}

function directFailingNodeFromRecord(record: UnknownRecord): string | null {
  const explicit = failingNodeFromRecord(record);
  if (explicit !== null) return explicit;
  return typeof record.name === "string" && record.name.trim() !== ""
    ? record.name.trim()
    : null;
}

function directFailingNode(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    const parsed = parseMaybeJson(trimmed);
    if (isRecord(parsed)) return directFailingNodeFromRecord(parsed);
    if (typeof parsed === "string") return parsed.trim() === "" ? null : parsed.trim();
    return /^[{[]/.test(trimmed) ? null : trimmed;
  }
  const parsed = parseMaybeJson(value);
  if (!isRecord(parsed)) return null;
  return directFailingNodeFromRecord(parsed);
}

function failingNodeFrom(sources: unknown[]): string | null {
  for (const source of sources) {
    const parsed = parseMaybeJson(source);
    if (!isRecord(parsed)) continue;
    const found = failingNodeFromRecord(parsed);
    if (found !== null) return found;
  }
  return null;
}

function executionFromDocument(value: unknown): unknown {
  const parsed = parseMaybeJson(value);
  if (isRecord(parsed)) {
    if (isRecord(parsed.execution)) return parsed.execution;
    if (Object.hasOwn(parsed, "data") && Object.hasOwn(parsed, "workflowId")) {
      return parsed;
    }
    if (Object.hasOwn(parsed, "runData")) return parsed;
  }
  return parsed;
}

interface ResolvedRunnerJobParts {
  workflow: unknown;
  payload: unknown;
  cassette: unknown;
  execution: unknown;
}

async function readArtifact(
  reader: ReplayArtifactReader | undefined,
  key: string | null | undefined,
): Promise<unknown | null> {
  if (reader === undefined || typeof key !== "string" || key.trim() === "") {
    return null;
  }
  try {
    const value = await Promise.resolve(reader.read(key));
    return value === undefined ? null : value;
  } catch {
    return null;
  }
}

async function resolveParts(
  input: ReplayStrategyInput,
  reader: ReplayArtifactReader | undefined,
): Promise<ResolvedRunnerJobParts> {
  const readKey = (key: string | null | undefined) => readArtifact(reader, key);
  const patchWorkflow = workflowFromPatch(input.patch);
  const rawPayloadKey =
    input.payloadObjectKey ??
    (isRecord(input.patchContext) ? input.patchContext.payloadObjectKey : null);
  const rawExecutionKey =
    input.executionObjectKey ??
    (isRecord(input.patchContext) ? input.patchContext.executionObjectKey : null);
  const rawWorkflowKey =
    input.workflowObjectKey ??
    (isRecord(input.patchContext) ? input.patchContext.workflowObjectKey : null);

  const payloadDocument = await readKey(
    typeof rawPayloadKey === "string" ? rawPayloadKey : null,
  );
  let execution =
    input.execution ??
    (await readKey(typeof rawExecutionKey === "string" ? rawExecutionKey : null));
  if (execution === null || execution === undefined) {
    execution = executionFromDocument(payloadDocument);
  }
  let workflow =
    patchWorkflow ??
    input.workflow ??
    workflowFromDocument(
      await readKey(typeof rawWorkflowKey === "string" ? rawWorkflowKey : null),
    );
  if (workflow === undefined || workflow === null) {
    workflow = workflowFromDocument(payloadDocument);
  }
  if (workflow === undefined || workflow === null) {
    workflow = workflowFromDocument(execution);
  }
  if (workflow === undefined || workflow === null) {
    workflow = { nodes: [], connections: {} };
  }
  let payload: unknown;
  if (input.payload !== undefined) {
    payload = input.payload;
  } else if (hasUsablePayload(input.failurePayload)) {
    payload = input.failurePayload;
  } else if (payloadDocument !== null) {
    payload = payloadFromDocument(payloadDocument);
  } else {
    payload = {};
  }
  if (payload === undefined) payload = {};
  let cassette = input.cassette;
  if (cassette === undefined && execution !== null && execution !== undefined) {
    try {
      cassette = buildCassetteFromExecution(execution, workflow).entries;
    } catch {
      cassette = [];
    }
  }
  if (cassette === undefined) cassette = [];
  return { workflow, payload, cassette, execution };
}

function deriveOutcome(record: UnknownRecord, reportAssertions: unknown): string {
  const explicit = textValue(record.outcome)?.toLowerCase();
  if (record.error !== undefined && record.error !== null && record.error !== "") {
    return "error";
  }
  if (explicit === "error") return "error";
  if (explicit === "failed") return "failed";
  if (
    record.workflowFailed === true ||
    record.workflow_failed === true ||
    record.timedOut === true ||
    record.timed_out === true
  ) {
    return "failed";
  }
  const nodeResults = firstDefined(record, ["nodeResults", "node_results", "nodes"]);
  if (
    Array.isArray(nodeResults) &&
    nodeResults.some(
      (entry) =>
        isRecord(entry) &&
        (entry.status === "error" ||
          entry.status === "failed" ||
          entry.ok === false ||
          entry.passed === false ||
          (typeof entry.error === "string" && entry.error.trim() !== "")),
    )
  ) {
    return "failed";
  }
  if (Array.isArray(reportAssertions)) {
    const failed = reportAssertions.some(
      (entry) =>
        isRecord(entry) &&
        (entry.passed === false ||
          entry.ok === false ||
          entry.status === "failed" ||
          entry.status === "error"),
    );
    if (failed) return "failed";
  }
  const violations = numberValue(firstDefined(record, ["violations"])) ?? 0;
  if (violations > 0) return "failed";
  if (explicit === "passed") return "passed";
  return "passed";
}

function extractReport(response: unknown): UnknownRecord {
  if (!isRecord(response)) return {};
  if (isRecord(response.report)) {
    return { ...response, ...response.report };
  }
  return response;
}

function ensureFailureAssertion(
  assertions: unknown,
  outcome: string,
  violations: number,
): unknown {
  if (outcome !== "failed" && outcome !== "error" && violations <= 0) {
    return assertions;
  }
  const normalized = normalizeReplayAssertions(assertions);
  if (normalized.some((assertion) => !assertion.passed)) return assertions;
  const list = Array.isArray(assertions)
    ? assertions
    : assertions === undefined || assertions === null
      ? []
      : [assertions];
  const name =
    violations > 0
      ? "zero_live_outbound_calls"
      : outcome === "error"
        ? "runner_error"
        : "runner_failed";
  return [
    ...list,
    {
      name,
      type: name,
      passed: false,
      actual: violations > 0 ? violations : outcome,
      message:
        violations > 0
          ? `unmatched outbound requests: ${violations}`
          : `runner reported outcome ${outcome}`,
    },
  ];
}

function mapReport(
  response: unknown,
  input: ReplayStrategyInput,
  clock: () => Date | string,
): ReplayStrategyExecution {
  const report = extractReport(response);
  const nodeResults =
    firstDefined(report, ["nodeResults", "node_results", "nodes"]) ?? [];
  const reportAssertions = Array.isArray(report.assertions)
    ? report.assertions
    : undefined;
  const outcome = deriveOutcome(report, reportAssertions);
  const violations = numberValue(report.violations) ?? 0;
  // Queued input assertions are pre-evaluation placeholders; only trust
  // assertions the runner actually evaluated, and synthesize a failure entry
  // for failed/error/violation reports that omit them.
  const assertions = ensureFailureAssertion(
    reportAssertions ?? [],
    outcome,
    violations,
  );
  const error =
    report.error === undefined || report.error === null || report.error === ""
      ? outcome === "error"
        ? "runner_error"
        : undefined
      : report.error;
  const logs = report.logs ?? {
    node_results: nodeResults,
    backend: report.backend ?? null,
    cleanup: report.cleanup ?? null,
    violations: report.violationRecords ?? report.violations_list ?? [],
  };
  const mapped: ReplayStrategyExecution = {
    outcome,
    assertions,
    mockedCalls:
      numberValue(firstDefined(report, ["mockedCalls", "mocked_calls"])) ?? 0,
    violations,
    durationMs:
      numberValue(firstDefined(report, ["durationMs", "duration_ms"])) ?? 0,
    startedAt:
      firstDefined(report, ["startedAt", "started_at"]) ??
      input.startedAt,
    completedAt:
      firstDefined(report, ["completedAt", "completed_at"]) ?? nowIso(clock),
    logs,
    nodeResults,
    node_results: nodeResults,
    nodes: nodeResults,
    cleanup: report.cleanup ?? null,
    backend: report.backend ?? null,
    caps: report.caps ?? report.limits ?? null,
    result: report,
  };
  if (error !== undefined) mapped.error = error;
  return mapped;
}

function resolveClientMethod(
  client: RunnerStrategyClient,
): (job: UnknownRecord, options?: unknown) => Promise<unknown> {
  for (const method of ["run", "execute", "runJob", "submit", "postJob"] as const) {
    const candidate = client[method];
    if (typeof candidate === "function") {
      return candidate.bind(client);
    }
  }
  throw new Error("runner client has no run method");
}

export function createRunnerStrategy(
  options: RunnerStrategyOptions | RunnerStrategyClient,
  maybeOptions: Omit<RunnerStrategyOptions, "client"> = {},
): ReplayStrategyPort {
  const normalized: RunnerStrategyOptions =
    isRecord(options) && isRecord((options as unknown as RunnerStrategyOptions).client)
      ? { ...(options as unknown as RunnerStrategyOptions), ...maybeOptions }
      : { client: options as RunnerStrategyClient, ...maybeOptions };
  const clock = normalized.now ?? (() => new Date());
  const runClient = resolveClientMethod(normalized.client);
  const reader = normalized.artifactReader;
  const name = normalized.name ?? "runner";
  return {
    name,
    async execute(input: ReplayStrategyInput): Promise<ReplayStrategyExecution> {
      const parts = await resolveParts(input, input.artifactReader ?? reader);
      const job: UnknownRecord = {
        jobId: `replay-${input.replayId}`,
        replayId: input.replayId,
        tenantId: input.tenantId,
        patchId: input.patchId,
        failureId: input.failureId,
        runnerType: input.runnerType,
        workflow: parts.workflow,
        payload: parts.payload,
        cassette: parts.cassette,
        assertions: input.assertions,
      };
      const failingNode =
        directFailingNode(input.failingNode) ??
        failingNodeFrom([
          input.failurePayload,
          isRecord(input.patchContext) ? input.patchContext.failurePayload : undefined,
        ]) ??
        null;
      if (failingNode !== null) job.failingNode = failingNode;
      const limits = input.limits ?? normalized.limits;
      if (limits !== undefined && limits !== null) job.limits = limits;
      const response = await runClient(job);
      return mapReport(response, input, clock);
    },
  };
}

export function createRunnerStrategies(
  options: RunnerStrategyOptions | RunnerStrategyClient,
  maybeOptions: Omit<RunnerStrategyOptions, "client"> = {},
): ReplayStrategyPort[] {
  return STRATEGY_NAMES.map((name) =>
    createRunnerStrategy(options, { ...maybeOptions, name }),
  );
}
