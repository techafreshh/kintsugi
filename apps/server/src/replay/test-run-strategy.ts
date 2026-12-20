/**
 * n8n evaluation test-run replay strategy (issue #100): preflights a configured
 * evaluation trigger, resolves a tenant-scoped n8n client, POSTs the patched
 * workflow to `/workflows/{id}/test-runs`, polls bounded until terminal, and
 * maps the result (or an explicit 409-class failure) into the replay pipeline.
 * All HTTP/retry behavior stays inside the injected n8n client.
 */
import {
  isTerminalTestRun,
  normalizeTestRunRecord,
} from "./test-run-normalize.js";
import {
  mapTestRunReport,
  testRunErrorExecution,
  type TestRunErrorDetails,
} from "./test-run-report.js";
import {
  hasEvaluationTrigger,
  resolveTestRunWorkflow,
} from "./test-run-workflow.js";
import type {
  ReplayStrategyExecution,
  ReplayStrategyInput,
  ReplayStrategyPort,
} from "./strategy.js";
import type { ReplayArtifactReader } from "./types.js";

type UnknownRecord = Record<string, unknown>;

export interface TestRunN8nClient {
  createTestRun(
    workflowId: string | number,
    input?: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ): Promise<unknown> | unknown;
  getTestRun(
    workflowId: string | number,
    runId: string | number,
  ): Promise<unknown> | unknown;
  listTestRuns?(
    workflowId: string | number,
    options?: unknown,
  ): Promise<unknown> | unknown;
}

export interface TestRunClientResolverInput {
  tenantId: string;
  instanceId: string | null;
  workflowId: string | null;
  replayId?: string;
  patchId?: string;
  failureId?: string | null;
}

export type TestRunClientResolver = (
  input: TestRunClientResolverInput,
) => TestRunN8nClient | null | undefined | Promise<TestRunN8nClient | null | undefined>;

export interface TestRunStrategyOptions {
  client?: TestRunN8nClient;
  resolveClient?: TestRunClientResolver;
  artifactReader?: ReplayArtifactReader;
  name?: string;
  now?: () => Date | string;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  maxPolls?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 250;
const DEFAULT_MAX_POLLS = 120;
const UNSUPPORTED_STATUSES = new Set([
  400, 402, 403, 404, 405, 409, 422, 501,
]);

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isClientLike(value: unknown): value is TestRunN8nClient {
  return (
    isRecord(value) &&
    (typeof value.createTestRun === "function" ||
      typeof value.getTestRun === "function")
  );
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  if (typeof error === "string" && error.trim() !== "") return error.trim();
  if (isRecord(error)) {
    const message = error.message;
    if (typeof message === "string" && message.trim() !== "") return message.trim();
    const code = error.code;
    if (typeof code === "string" && code.trim() !== "") return code.trim();
  }
  return "test run request failed";
}

function statusNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && /^\d{3}$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

function errorStatus(error: unknown): number | null {
  if (!isRecord(error)) return null;
  const direct = [
    error.status,
    error.statusCode,
    error.status_code,
    error.httpStatus,
    error.http_status,
  ];
  for (const candidate of direct) {
    const status = statusNumber(candidate);
    if (status !== null) return status;
  }
  const response = error.response;
  if (isRecord(response)) {
    const status = statusNumber(
      response.status ?? response.statusCode ?? response.status_code,
    );
    if (status !== null) return status;
  }
  if (error.cause !== undefined) {
    const nested = errorStatus(error.cause);
    if (nested !== null) return nested;
  }
  const message = errorMessage(error);
  const match = message.match(/(?:HTTP|\bstatus(?:Code)?[\s:=]+)\s*(\d{3})/i);
  return match === null ? null : Number(match[1]);
}

function runIdFrom(record: UnknownRecord): string | null {
  for (const key of ["id", "runId", "run_id", "testRunId", "test_run_id"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function idempotencyKeyFor(input: ReplayStrategyInput): string {
  const suffix =
    (typeof input.replayId === "string" && input.replayId.trim() !== ""
      ? input.replayId
      : null) ??
    (typeof input.patchId === "string" && input.patchId.trim() !== ""
      ? input.patchId
      : null) ??
    "run";
  return `test-run-${suffix}`.replace(/[^\x21-\x7E]/g, "-").slice(0, 128);
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

export function createTestRunStrategy(
  optionsOrClient:
    | TestRunStrategyOptions
    | TestRunN8nClient
    | TestRunClientResolver = {},
): ReplayStrategyPort {
  const options: TestRunStrategyOptions =
    typeof optionsOrClient === "function"
      ? { resolveClient: optionsOrClient }
      : isClientLike(optionsOrClient)
        ? { client: optionsOrClient }
        : (optionsOrClient as TestRunStrategyOptions);
  const directClient = options.client;
  const resolver = options.resolveClient;
  const artifactReader = options.artifactReader;
  const clock = options.now ?? (() => new Date());
  const sleep = options.sleep ?? defaultSleep;
  const pollIntervalMs = positiveNumber(
    options.pollIntervalMs,
    DEFAULT_POLL_INTERVAL_MS,
  );
  const maxPolls = Math.max(
    0,
    Math.round(positiveNumber(options.maxPolls, DEFAULT_MAX_POLLS)),
  );
  const name = options.name ?? "test-run";

  function fail(
    input: ReplayStrategyInput,
    details: TestRunErrorDetails,
  ): ReplayStrategyExecution {
    return testRunErrorExecution(input, details, clock);
  }

  return {
    name,
    async execute(input: ReplayStrategyInput): Promise<ReplayStrategyExecution> {
      const resolved = await resolveTestRunWorkflow(
        input,
        input.artifactReader ?? artifactReader,
      );
      if (resolved.workflow === null) {
        return fail(input, {
          code: "test_run_workflow_unavailable",
          status: 409,
          message: "test-run requires a resolved workflow",
          logs: { operation: "preflight" },
        });
      }
      if (!hasEvaluationTrigger(resolved.workflow)) {
        return fail(input, {
          code: "evaluation_trigger_missing",
          status: 409,
          message: "workflow has no configured evaluation trigger",
          logs: {
            operation: "preflight",
            workflow_id: resolved.workflowId,
            instance_id: resolved.instanceId,
          },
        });
      }
      if (resolved.workflowId === null) {
        return fail(input, {
          code: "test_run_workflow_unavailable",
          status: 409,
          message: "test-run requires a workflow id",
          logs: {
            operation: "preflight",
            instance_id: resolved.instanceId,
          },
        });
      }
      const workflowId = resolved.workflowId;

      let client: TestRunN8nClient | null = directClient ?? null;
      if (client === null && resolver !== undefined) {
        try {
          client =
            (await resolver({
              tenantId: input.tenantId,
              instanceId: resolved.instanceId,
              workflowId,
              replayId: input.replayId,
              patchId: input.patchId,
              failureId: input.failureId,
            })) ?? null;
        } catch (error) {
          return fail(input, {
            code: "test_run_instance_unavailable",
            status: 409,
            message: `test-run client resolution failed: ${errorMessage(error)}`,
            logs: {
              operation: "resolve_client",
              workflow_id: workflowId,
              instance_id: resolved.instanceId,
            },
          });
        }
      }
      if (client === null || typeof client.createTestRun !== "function") {
        return fail(input, {
          code: "test_run_instance_unavailable",
          status: 409,
          message: "no n8n instance client is available for test-run",
          logs: {
            operation: "resolve_client",
            workflow_id: workflowId,
            instance_id: resolved.instanceId,
          },
        });
      }

      const workflow = isRecord(resolved.workflow)
        ? resolved.workflow
        : {};
      const body: Record<string, unknown> = {
        ...workflow,
        workflow,
        workflowId,
      };
      let phase = "create";
      let runId: string | null = null;
      try {
        let response = await client.createTestRun(workflowId, body, {
          idempotencyKey: idempotencyKeyFor(input),
        });
        let latest = normalizeTestRunRecord(response);
        if (isTerminalTestRun(latest)) {
          return mapTestRunReport(response, input, clock);
        }
        runId = runIdFrom(latest);
        if (runId === null) {
          return fail(input, {
            code: "test_run_invalid_response",
            status: 502,
            message: "test run response is pending without an id",
            logs: { operation: "create", workflow_id: workflowId },
          });
        }
        if (typeof client.getTestRun !== "function") {
          return fail(input, {
            code: "test_run_poll_unavailable",
            status: 502,
            message: "test run client cannot poll pending runs",
            logs: { operation: "poll", workflow_id: workflowId, run_id: runId },
          });
        }
        phase = "poll";
        for (let poll = 0; poll < maxPolls; poll += 1) {
          await sleep(pollIntervalMs);
          response = await client.getTestRun(workflowId, runId);
          latest = normalizeTestRunRecord(response);
          if (isTerminalTestRun(latest)) {
            return mapTestRunReport(response, input, clock);
          }
        }
        return fail(input, {
          code: "test_run_timeout",
          status: 504,
          message: `test run ${runId} did not complete after ${maxPolls} poll(s)`,
          logs: {
            operation: "poll",
            workflow_id: workflowId,
            run_id: runId,
            last_status: latest.status ?? latest.state ?? null,
            last_response: latest,
          },
        });
      } catch (error) {
        const httpStatus = errorStatus(error);
        const rawMessage = errorMessage(error);
        const logs = {
          operation: phase,
          workflow_id: workflowId,
          run_id: runId,
          http_status: httpStatus,
        };
        if (httpStatus !== null && UNSUPPORTED_STATUSES.has(httpStatus)) {
          return fail(input, {
            code: "test_run_unsupported",
            status: 409,
            message: `test run API unsupported (HTTP ${httpStatus}): ${rawMessage}`,
            logs,
          });
        }
        if (httpStatus === 429) {
          return fail(input, {
            code: "test_run_rate_limited",
            status: 429,
            message: `test run API rate limited after retries: ${rawMessage}`,
            logs,
          });
        }
        if (httpStatus === 401) {
          return fail(input, {
            code: "test_run_unauthorized",
            status: 401,
            message: `test run API unauthorized: ${rawMessage}`,
            logs,
          });
        }
        return fail(input, {
          code: "test_run_failed",
          status: 502,
          message: `test run request failed: ${rawMessage}`,
          logs,
        });
      }
    },
  };
}
