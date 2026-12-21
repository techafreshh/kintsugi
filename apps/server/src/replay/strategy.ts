/**
 * Replay strategy boundary (issue #97): named strategies, approval-gated
 * `retry`, and the injected strategy port. Pure domain code: no framework,
 * SQL, or concrete runner/mock implementations live here.
 */

export const REPLAY_STRATEGIES = ["runner", "test-run", "retry"] as const;

export type ReplayStrategy = (typeof REPLAY_STRATEGIES)[number];

export type ReplayStrategyName = ReplayStrategy;

const STRATEGY_SET = new Set<string>(REPLAY_STRATEGIES);

/** Normalizes boundary-safe strategy aliases to canonical strategy names. */
export function normalizeReplayStrategy(value: unknown): ReplayStrategy | null {
  if (typeof value !== "string") return null;
  const key = value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-");
  if (key === "") return null;
  if (key === "testrun") return "test-run";
  return STRATEGY_SET.has(key) ? (key as ReplayStrategy) : null;
}

export function isReplayStrategy(value: unknown): value is ReplayStrategy {
  return typeof value === "string" && STRATEGY_SET.has(value);
}

/** Only post-approval `retry` needs an approved/promoted patch or approval row. */
export function strategyRequiresApproval(strategy: ReplayStrategy): boolean {
  return strategy === "retry";
}

export type ReplayStrategySelection =
  | { ok: true; strategy: ReplayStrategy }
  | { ok: false; error: "invalid_strategy" | "approval_required" };

/**
 * Resolves the requested strategy (default `runner`) and enforces the retry
 * approval gate when the caller already knows approval state.
 */
export function selectReplayStrategy(
  value: unknown,
  options: { approved?: boolean } = {},
): ReplayStrategySelection {
  const absent =
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "");
  const strategy = absent ? "runner" : normalizeReplayStrategy(value);
  if (strategy === null) return { ok: false, error: "invalid_strategy" };
  if (strategyRequiresApproval(strategy) && options.approved !== true) {
    return { ok: false, error: "approval_required" };
  }
  return { ok: true, strategy };
}

export interface ReplayStrategyInput {
  tenantId: string;
  replayId: string;
  patchId: string;
  failureId: string | null;
  runnerType: ReplayStrategy;
  instanceId?: string | null;
  workflowId?: string | null;
  patch: unknown;
  assertions: unknown[];
  startedAt: string;
  failureStatus?: string | null;
  artifactReader?: {
    read(key: string): Promise<unknown | null> | unknown | null;
  };
  workflow?: unknown;
  payload?: unknown;
  execution?: unknown;
  cassette?: unknown;
  limits?: unknown;
  failurePayload?: unknown;
  failureTimeline?: unknown;
  payloadObjectKey?: string | null;
  executionObjectKey?: string | null;
  workflowObjectKey?: string | null;
  patchContext?: unknown;
  [key: string]: unknown;
}

export interface ReplayStrategyExecution {
  outcome?: unknown;
  assertions?: unknown;
  mockedCalls?: unknown;
  mocked_calls?: unknown;
  violations?: unknown;
  durationMs?: unknown;
  duration_ms?: unknown;
  startedAt?: unknown;
  started_at?: unknown;
  completedAt?: unknown;
  completed_at?: unknown;
  logs?: unknown;
  error?: unknown;
  result?: unknown;
  [key: string]: unknown;
}

/** Injected runner boundary; concrete strategies arrive from later issues. */
export interface ReplayStrategyPort {
  name: ReplayStrategy | string;
  execute(
    input: ReplayStrategyInput,
  ): Promise<ReplayStrategyExecution> | ReplayStrategyExecution;
}

export type ReplayStrategyRegistry =
  | ReplayStrategyPort
  | ReplayStrategyPort[]
  | Map<string, ReplayStrategyPort>
  | Record<string, ReplayStrategyPort>;

/** Finds the matching strategy port in an array, map, or single-port registry. */
export function resolveReplayStrategyPort(
  registry: ReplayStrategyRegistry | undefined,
  name: ReplayStrategy,
  fallback?: ReplayStrategyPort,
): ReplayStrategyPort | null {
  const matches = (port: ReplayStrategyPort | undefined): boolean => {
    if (port === undefined || port === null) return false;
    if (typeof port.execute !== "function") return false;
    const rawName = port.name;
    if (rawName === undefined || rawName === null || rawName === "") return true;
    return normalizeReplayStrategy(rawName) === name;
  };
  if (Array.isArray(registry)) {
    const found = registry.find((port) => matches(port));
    return found ?? (matches(fallback) ? fallback! : null);
  }
  if (registry !== undefined && registry !== null && typeof registry === "object") {
    if (registry instanceof Map) {
      for (const [key, port] of registry.entries()) {
        if (normalizeReplayStrategy(key) !== name) continue;
        if (port !== null && typeof port?.execute === "function") return port;
      }
      for (const port of registry.values()) {
        if (matches(port)) return port;
      }
      return matches(fallback) ? fallback! : null;
    }
    if (typeof (registry as ReplayStrategyPort).execute === "function") {
      const single = registry as ReplayStrategyPort;
      return matches(single) ? single : null;
    }
    const record = registry as Record<string, ReplayStrategyPort>;
    for (const [key, port] of Object.entries(record)) {
      if (normalizeReplayStrategy(key) !== name) continue;
      if (port !== null && typeof port?.execute === "function") return port;
    }
    for (const port of Object.values(record)) {
      if (matches(port)) return port;
    }
  }
  return matches(fallback) ? fallback! : null;
}
