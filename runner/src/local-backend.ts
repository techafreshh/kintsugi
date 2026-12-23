/**
 * Deterministic local runner backend (issue #99): executes the transformed
 * workflow in-process against a loopback cassette mock proxy. Used for
 * explicit local mode and as the auto fallback when no Docker daemon is
 * available; it never invokes external binaries or performs live egress.
 */
import {
  resolveJobLimits,
  type RunnerConfig,
  type RunnerLimits,
} from "./config.js";
import type {
  BackendExecutionResult,
  RunnerBackend,
  RunnerBackendContext,
} from "./backend.js";
import type { NormalizedRunnerJob } from "./job.js";
import { executeLocalNode, type LocalItem, type LocalNodeContext } from "./local-nodes.js";
import { startMockProxyServer } from "./mock-proxy.js";
import { transformWorkflow } from "./workflow-transform.js";

type UnknownRecord = Record<string, unknown>;

export interface LocalBackendOptions {
  config?: Partial<RunnerConfig>;
  env?: NodeJS.ProcessEnv;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface Edge {
  target: string;
  branch: number;
}

function outgoingEdges(connections: UnknownRecord, from: string): Edge[] {
  const entry = connections[from];
  if (!isRecord(entry) || !Array.isArray(entry.main)) return [];
  const edges: Edge[] = [];
  entry.main.forEach((branch, branchIndex) => {
    if (!Array.isArray(branch)) return;
    for (const target of branch) {
      if (isRecord(target) && typeof target.node === "string" && target.node !== "") {
        edges.push({ target: target.node, branch: branchIndex });
      }
    }
  });
  return edges;
}

function nodeFailed(result: UnknownRecord): boolean {
  return result.status === "error" || result.ok === false;
}

function retryAttemptsFor(node: UnknownRecord): number {
  if (node.retryOnFail !== true) return 1;
  const configured = [node.maxTries, node.retries].find(
    (value) => typeof value === "number" && Number.isFinite(value),
  ) as number | undefined;
  const raw = configured ?? 3;
  return Math.min(5, Math.max(1, Math.floor(raw)));
}

interface GraphResult {
  nodeResults: UnknownRecord[];
  output: unknown;
  workflowFailed: boolean;
  error: string | null;
}

async function executeWorkflowGraph(
  job: NormalizedRunnerJob,
  nodeMap: Map<string, UnknownRecord>,
  connections: UnknownRecord,
  context: LocalNodeContext,
  isStopped: () => boolean,
  nodeResults: UnknownRecord[],
): Promise<GraphResult> {
  const nodes = [...nodeMap.values()];
  if (nodes.length === 0) {
    return { nodeResults: [], output: null, workflowFailed: false, error: null };
  }
  const allNames = new Set(nodes.map((node) => String(node.name)));
  const incomingCount = new Map<string, number>();
  for (const name of allNames) incomingCount.set(name, 0);
  for (const from of allNames) {
    for (const edge of outgoingEdges(connections, from)) {
      if (allNames.has(edge.target)) {
        incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
      }
    }
  }
  const starts = nodes
    .filter((node) => (incomingCount.get(String(node.name)) ?? 0) === 0)
    .map((node) => String(node.name));
  const order: string[] = [];
  const remaining = new Map(incomingCount);
  const queue = [...starts];
  if (queue.length === 0) queue.push(String(nodes[0]?.name));
  const visited = new Set<string>();
  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (visited.has(name)) continue;
    visited.add(name);
    order.push(name);
    for (const edge of outgoingEdges(connections, name)) {
      if (!allNames.has(edge.target)) continue;
      const next = (remaining.get(edge.target) ?? 1) - 1;
      remaining.set(edge.target, next);
      if (next <= 0) queue.push(edge.target);
    }
  }
  for (const node of nodes) {
    const name = String(node.name);
    if (!visited.has(name)) order.push(name);
  }

  const pendingInputs = new Map<string, LocalItem[]>();
  let workflowFailed = false;
  let lastOutput: unknown = null;
  let failedError: string | null = null;

  for (const name of order) {
    if (isStopped()) break;
    const node = nodeMap.get(name);
    if (node === undefined) continue;
    const inputItems = pendingInputs.get(name) ?? [];
    const started = Date.now();
    const retryConfigured = node.retryOnFail === true;
    const maxAttempts = retryAttemptsFor(node);
    let attempts = 0;
    let outcome = await executeLocalNode(
      { ...node, name } as { name: string; type: string; parameters?: UnknownRecord },
      inputItems,
      context,
    );
    attempts += 1;
    while (
      outcome.status === "error" &&
      attempts < maxAttempts &&
      !isStopped()
    ) {
      outcome = await executeLocalNode(
        { ...node, name } as { name: string; type: string; parameters?: UnknownRecord },
        inputItems,
        context,
      );
      attempts += 1;
    }
    const durationMs = Math.max(0, Date.now() - started);
    const failed = outcome.status === "error";
    const result: UnknownRecord = {
      name,
      node: name,
      type: String(node.type ?? "unknown"),
      status: failed ? "error" : "success",
      ok: !failed,
      passed: !failed,
      error: outcome.error ?? null,
      output: outcome.output,
      items_out: outcome.items.length,
      durationMs,
      ...(retryConfigured ? { attempts } : {}),
    };
    nodeResults.push(result);
    if (failed) {
      workflowFailed = true;
      failedError = outcome.error ?? "node_failed";
      const parameters = isRecord(node.parameters) ? node.parameters : {};
      const continueOnError =
        node.onError === "continueRegularOutput" ||
        node.onError === "continueErrorOutput" ||
        node.continueOnFail === true ||
        parameters.continueOnFail === true;
      if (!continueOnError) {
        lastOutput = null;
        break;
      }
    }
    lastOutput = outcome.output;
    for (const edge of outgoingEdges(connections, name)) {
      if (!nodeMap.has(edge.target)) continue;
      const branchItems =
        outcome.branches[edge.branch] ?? outcome.branches[0] ?? outcome.items;
      const existing = pendingInputs.get(edge.target) ?? [];
      pendingInputs.set(edge.target, [...existing, ...branchItems]);
    }
  }
  return {
    nodeResults,
    output: lastOutput,
    workflowFailed,
    error: workflowFailed ? failedError : null,
  };
}

function combinedLimits(
  config: RunnerConfig,
  job: NormalizedRunnerJob,
  context: RunnerBackendContext,
): RunnerLimits {
  return context.limits ?? resolveJobLimits(config, job.limits);
}

export function createLocalBackend(
  options: LocalBackendOptions = {},
): RunnerBackend {
  const config: RunnerConfig = {
    port: 8099,
    host: "",
    tokenSecret: "",
    backend: "local",
    dockerBin: "docker",
    n8nImage: "n8nio/n8n:latest",
    cpuLimit: 1,
    memoryMb: 512,
    timeoutMs: 30_000,
    pidsLimit: 128,
    maxBodyBytes: 1_048_576,
    proxyPort: 18080,
    ...options.config,
  };

  return {
    name: "local",
    async execute(
      job: NormalizedRunnerJob,
      context: RunnerBackendContext = {
        limits: resolveJobLimits(config, job.limits),
      },
    ): Promise<BackendExecutionResult> {
      const limits = combinedLimits(config, job, context);
      const startedAt = Date.now();
      const suppliedDeadline = context.deadlineAt;
      const deadlineAt =
        typeof suppliedDeadline === "number" && Number.isFinite(suppliedDeadline)
          ? Math.min(suppliedDeadline, startedAt + limits.timeoutMs)
          : startedAt + limits.timeoutMs;
      const executionTimeoutMs = Math.max(1, deadlineAt - Date.now());
      const transformed = transformWorkflow(job.workflow, {
        payload: job.payload,
        rewriteHttpUrls: false,
      });
      const workflowNodes = Array.isArray(transformed.workflow.nodes)
        ? transformed.workflow.nodes
        : [];
      const nodeMap = new Map<string, UnknownRecord>();
      for (const node of workflowNodes) {
        if (isRecord(node) && typeof node.name === "string") nodeMap.set(node.name, node);
      }
      const connections = isRecord(transformed.workflow.connections)
        ? transformed.workflow.connections
        : {};
      const proxy = await startMockProxyServer({ cassette: job.cassette });
      let stopped = false;
      let timedOut = false;
      const nodeResults: UnknownRecord[] = [];
      let graphResult: GraphResult = {
        nodeResults,
        output: null,
        workflowFailed: false,
        error: null,
      };
      const contextNode: LocalNodeContext = {
        payload: job.payload,
        proxy: { host: "127.0.0.1", port: proxy.port },
        deadlineAt,
        nodeState: new Map(),
        ...(context.signal !== undefined ? { signal: context.signal } : {}),
      };
      let timer: NodeJS.Timeout | undefined;
      try {
        const timeoutPromise = new Promise<null>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            stopped = true;
            resolve(null);
          }, executionTimeoutMs);
        });
        const execution = executeWorkflowGraph(
          job,
          nodeMap,
          connections,
          contextNode,
          () => stopped || context.signal?.aborted === true || Date.now() >= deadlineAt,
          nodeResults,
        );
        const completed = await Promise.race([
          execution.then((result) => {
            graphResult = result;
            return result;
          }),
          timeoutPromise,
        ]);
        if (completed === null || Date.now() >= deadlineAt) {
          timedOut = true;
        }
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        await proxy.close();
      }
      const proxyReport = proxy.report();
      const durationMs = Math.max(0, Date.now() - startedAt);
      const aborted = context.signal?.aborted === true;
      const error = timedOut
        ? "timeout"
        : aborted
          ? graphResult.error ?? "execution aborted"
          : graphResult.error;
      return {
        backend: "local",
        nodeResults: graphResult.nodeResults,
        logs: {
          node_results: graphResult.nodeResults,
          calls: proxyReport.calls,
          violations: proxyReport.violationRecords,
          commands: [],
        },
        mockedCalls: proxyReport.mockedCalls,
        violations: proxyReport.violations,
        calls: proxyReport.calls,
        violationRecords: proxyReport.violationRecords,
        error: timedOut || aborted ? error ?? null : null,
        workflowFailed: graphResult.workflowFailed,
        timedOut,
        output: graphResult.output,
        caps: { ...limits },
        cleanup: {
          containersRemoved: 0,
          tempFilesRemoved: true,
          complete: true,
        },
      };
    },
  };
}

export const createLocalRunnerBackend = createLocalBackend;
