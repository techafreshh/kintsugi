/**
 * Runner orchestration (issue #99): chooses the docker/local/auto backend,
 * enforces configured job limits, guarantees cleanup metadata, and shapes the
 * canonical runner report. Auto-fallback failures never escape as raw throws:
 * they become canonical error reports that keep fallback provenance logs.
 */
import type { BackendExecutionResult, RunnerBackend } from "./backend.js";
import type { DockerBackendOptions } from "./docker-backend.js";
import {
  loadRunnerConfig,
  resolveJobLimits,
  type RunnerConfig,
  type RunnerLimits,
} from "./config.js";
import { normalizeRunnerJob, type NormalizedRunnerJob } from "./job.js";
import { createLocalBackend } from "./local-backend.js";
import { buildRunnerReport } from "./report.js";
import type { CommandRunnerLike } from "./command-runner.js";

export interface RunnerOptions {
  config?: Partial<RunnerConfig>;
  env?: NodeJS.ProcessEnv;
  backend?: RunnerBackend | string;
  localBackend?: RunnerBackend;
  dockerBackend?: RunnerBackend;
  commandRunner?: CommandRunnerLike;
  dockerOptions?: Omit<DockerBackendOptions, "config" | "commandRunner">;
  clock?: () => Date | number | string;
  now?: () => Date | number | string;
}

export interface RunnerRunContext {
  signal?: AbortSignal;
}

export interface Runner {
  readonly config: RunnerConfig;
  run(jobInput: unknown, context?: RunnerRunContext): Promise<Record<string, unknown>>;
  execute(jobInput: unknown, context?: RunnerRunContext): Promise<Record<string, unknown>>;
  runJob(jobInput: unknown, context?: RunnerRunContext): Promise<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nowIso(clock: () => Date | number | string): string {
  const value = clock();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
}

function errorMessage(error: unknown): string {
  let message = "";
  try {
    if (error instanceof Error && typeof error.message === "string") {
      message = error.message;
    } else {
      message = String(error);
    }
  } catch {
    message = "";
  }
  return message.trim() === "" ? "runner_error" : message;
}

function failureResult(
  backend: string,
  error: string,
  caps: Record<string, unknown>,
  timedOut = false,
): BackendExecutionResult {
  return {
    backend,
    nodeResults: [],
    mockedCalls: 0,
    violations: 0,
    calls: [],
    violationRecords: [],
    error,
    timedOut,
    caps,
    cleanup: { containersRemoved: 0, tempFilesRemoved: true, complete: true },
  };
}

type BackendLike = RunnerBackend | {
  execute?: RunnerBackend["execute"];
  start?: RunnerBackend["execute"];
};

function backendExecutor(
  backend: BackendLike,
): (job: NormalizedRunnerJob, context: Parameters<RunnerBackend["execute"]>[1]) => Promise<BackendExecutionResult> {
  const candidate = backend as {
    execute?: RunnerBackend["execute"];
    start?: RunnerBackend["execute"];
  };
  if (typeof candidate.execute === "function") {
    return candidate.execute.bind(backend);
  }
  if (typeof candidate.start === "function") {
    return candidate.start.bind(backend);
  }
  throw new Error("runner backend has no execute/start method");
}

export function createRunner(options: RunnerOptions = {}): Runner {
  const env = options.env ?? process.env;
  const config: RunnerConfig = { ...loadRunnerConfig(env), ...(options.config ?? {}) };
  const clock = options.clock ?? options.now ?? (() => new Date());
  const localBackend = options.localBackend ?? createLocalBackend({ config });
  const injectedBackend =
    isRecord(options.backend) && options.backend !== null
      ? (options.backend as unknown as RunnerBackend)
      : null;
  const requestedKind = injectedBackend !== null
    ? "injected"
    : typeof options.backend === "string"
      ? options.backend
      : config.backend;

  let dockerBackendPromise: Promise<RunnerBackend> | null = null;

  function loadDockerBackend(): Promise<RunnerBackend> {
    if (dockerBackendPromise === null) {
      const injectedDocker = options.dockerBackend;
      dockerBackendPromise = injectedDocker !== undefined
        ? Promise.resolve(injectedDocker)
        : import("./docker-backend.js").then(({ createDockerBackend }) =>
            createDockerBackend({
              ...(options.dockerOptions ?? {}),
              config,
              env,
              commandRunner: options.commandRunner,
            }),
          );
    }
    return dockerBackendPromise;
  }

  async function selectBackend(): Promise<RunnerBackend> {
    if (injectedBackend !== null) return injectedBackend;
    if (requestedKind === "local") return localBackend;
    if (requestedKind === "docker") return loadDockerBackend();
    if (requestedKind === "auto") {
      let dockerBackend: RunnerBackend | null = null;
      let available = false;
      try {
        dockerBackend = await loadDockerBackend();
        available = typeof dockerBackend.preflight === "function"
          ? await dockerBackend.preflight()
          : false;
      } catch {
        available = false;
      }
      return available && dockerBackend !== null ? dockerBackend : localBackend;
    }
    return localBackend;
  }

  function sanitizeMessage(message: string): string {
    let safe = message;
    if (config.tokenSecret !== "") {
      safe = safe.replaceAll(config.tokenSecret, "[secret]");
    }
    return safe.replace(/\bBearer\s+\S+/gi, "Bearer [token]");
  }

  async function runLocalFallback(
    job: NormalizedRunnerJob,
    limits: RunnerLimits,
    context: RunnerRunContext,
    dockerError: unknown,
    deadlineAt: number,
  ): Promise<BackendExecutionResult> {
    const dockerMessage =
      dockerError === null || dockerError === undefined
        ? null
        : sanitizeMessage(errorMessage(dockerError));
    const fallbackLogs = { fallback_from: "docker", docker_error: dockerMessage };
    let result: BackendExecutionResult;
    try {
      result = await localBackend.execute(job, {
        limits,
        signal: context.signal,
        deadlineAt,
      });
    } catch (fallbackError) {
      result = failureResult("local", sanitizeMessage(errorMessage(fallbackError)), {
        ...limits,
      });
    }
    try {
      result.logs = isRecord(result.logs)
        ? { ...result.logs, ...fallbackLogs }
        : fallbackLogs;
    } catch {
      // A frozen or hostile result must still produce its canonical report.
    }
    return result;
  }

  async function run(
    jobInput: unknown,
    context: RunnerRunContext = {},
  ): Promise<Record<string, unknown>> {
    const job = normalizeRunnerJob(jobInput);
    const limits = resolveJobLimits(config, job.limits);
    const startedAt = nowIso(clock);
    const startedMs = Date.now();
    const deadlineAt = startedMs + limits.timeoutMs;
    const backend = await selectBackend();
    const selectedLocal = backend === localBackend;
    const canAutoFallback = requestedKind === "auto" && injectedBackend === null;
    let result: BackendExecutionResult | null = null;
    let backendName = backend.name;
    try {
      result = await backendExecutor(backend)(job, {
        limits,
        signal: context.signal,
        deadlineAt,
      });
      if (canAutoFallback && !selectedLocal && result.infrastructureError === true) {
        result = await runLocalFallback(job, limits, context, result.error ?? null, deadlineAt);
        backendName = "local";
      }
    } catch (error) {
      const messageSafe = sanitizeMessage(errorMessage(error));
      if (canAutoFallback && !selectedLocal) {
        result = await runLocalFallback(job, limits, context, messageSafe, deadlineAt);
        backendName = "local";
      } else {
        result = failureResult(backendName, messageSafe, { ...limits });
      }
    }
    if (result === null) {
      result = failureResult(backendName, "runner_error", { ...limits });
    }
    const durationMs = Math.max(0, Date.now() - startedMs);
    const completedAt = nowIso(clock);
    const cleanup = result.cleanup ?? {
      containersRemoved: 0,
      tempFilesRemoved: true,
      complete: true,
    };
    const report = buildRunnerReport({
      jobId: job.jobId,
      replayId: job.replayId,
      tenantId: job.tenantId,
      patchId: job.patchId,
      failureId: job.failureId,
      runnerType: job.runnerType,
      backend: result.backend ?? backendName,
      nodeResults: result.nodeResults,
      logs: result.logs,
      mockedCalls: result.mockedCalls,
      violations: result.violations,
      calls: result.calls,
      violationRecords: result.violationRecords,
      assertions: job.assertions,
      durationMs,
      startedAt,
      completedAt,
      limits: { ...limits },
      caps: result.caps ?? { ...limits },
      cleanup,
      output: result.output,
      failingNode: job.failingNode,
      error: result.error ?? null,
      timedOut: result.timedOut === true,
      workflowFailed: result.workflowFailed === true,
    });
    return report;
  }

  return {
    config,
    run,
    execute: run,
    runJob: run,
  };
}

export const createRunnerOrchestrator = createRunner;
