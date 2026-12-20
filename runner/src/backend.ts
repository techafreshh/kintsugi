/** Shared backend/runner contracts for the standalone replay runner. */
import type { RunnerLimits } from "./config.js";
import type { NormalizedRunnerJob } from "./job.js";

export interface RunnerBackendContext {
  limits: RunnerLimits;
  signal?: AbortSignal;
  deadlineAt?: number;
}

export interface BackendExecutionResult {
  backend: string;
  nodeResults: unknown[];
  logs?: unknown;
  mockedCalls: number;
  violations: number;
  calls?: unknown[];
  violationRecords?: unknown[];
  error?: string | null;
  timedOut?: boolean;
  workflowFailed?: boolean;
  infrastructureError?: boolean;
  cleanup?: Record<string, unknown>;
  caps?: Record<string, unknown>;
  output?: unknown;
}

export interface RunnerBackend {
  name: string;
  preflight?(): Promise<boolean> | boolean;
  execute(
    job: NormalizedRunnerJob,
    context?: RunnerBackendContext,
  ): Promise<BackendExecutionResult>;
}
