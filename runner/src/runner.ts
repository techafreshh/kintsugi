/**
 * Runner orchestration (issue #99): chooses the docker/local/auto backend,
 * enforces configured job limits, guarantees cleanup metadata, and shapes the
 * canonical runner report.
 */
import type { BackendExecutionResult, RunnerBackend } from "./backend.js";
import { createDockerBackend, type DockerBackendOptions } from "./docker-backend.js";
import {
  loadRunnerConfig,
  resolveJobLimits,
  type RunnerConfig,
} from "./config.js";
import { normalizeRunnerJob, type NormalizedRunnerJob } from "./job.js";
import { createLocalBackend } from "./local-backend.js";
import { buildRunnerReport } from "./report.js";
import type { CommandRunnerLike } from "./command-runner.js";

export interface RunnerOptions {
  config?: Partial<RunnerConfig>;
  env?: NodeJS.ProcessEnv;
  backend?: RunnerBackend | string;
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
  const localBackend = createLocalBackend({ config });
  const dockerBackend = createDockerBackend({
    ...(options.dockerOptions ?? {}),
    config,
    env,
    commandRunner: options.commandRunner,
  });
  const injectedBackend =
    isRecord(options.backend) && options.backend !== null
      ? (options.backend as unknown as RunnerBackend)
      : null;
  const requestedKind = injectedBackend !== null
    ? "injected"
    : typeof options.backend === "string"
      ? options.backend
      : config.backend;

  async function selectBackend(): Promise<RunnerBackend> {
    if (injectedBackend !== null) return injectedBackend;
    if (requestedKind === "local") return localBackend;
    if (requestedKind === "docker") return dockerBackend;
    if (requestedKind === "auto") {
      let available = false;
      try {
        available = typeof dockerBackend.preflight === "function"
          ? await dockerBackend.preflight()
          : false;
      } catch {
        available = false;
      }
      return available ? dockerBackend : localBackend;
    }
    return localBackend;
  }

  async function run(
    jobInput: unknown,
    context: RunnerRunContext = {},
  ): Promise<Record<string, unknown>> {
    const job = normalizeRunnerJob(jobInput);
    const limits = resolveJobLimits(config, job.limits);
    const startedAt = nowIso(clock);
    const startedMs = Date.now();
    const backend = await selectBackend();
    let result: BackendExecutionResult | null = null;
    let backendName = backend.name;
    try {
      result = await backendExecutor(backend)(job, {
        limits,
        signal: context.signal,
        deadlineAt: startedMs + limits.timeoutMs,
      });
      if (
        requestedKind === "auto" &&
        injectedBackend === null &&
        result.infrastructureError === true
      ) {
        const fallback = await localBackend.execute(job, {
          limits,
          signal: context.signal,
          deadlineAt: Date.now() + limits.timeoutMs,
        });
        fallback.logs = isRecord(fallback.logs)
          ? { ...fallback.logs, fallback_from: "docker", docker_error: result.error ?? null }
          : { fallback_from: "docker", docker_error: result.error ?? null };
        result = fallback;
        backendName = "local";
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const messageSafe = message
        .replaceAll(config.tokenSecret, "[secret]")
        .replace(/\bBearer\s+\S+/gi, "Bearer [token]");
      if (requestedKind === "auto" && injectedBackend === null) {
        result = await localBackend.execute(job, {
          limits,
          signal: context.signal,
          deadlineAt: Date.now() + limits.timeoutMs,
        });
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
