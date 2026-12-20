/**
 * Runner configuration and cap resolution (issue #99): parses env defaults,
 * accepts canonical aliases, and clamps job-requested limits so jobs can only
 * lower the configured maxima.
 */
export type RunnerBackendKind = "auto" | "docker" | "local";

export interface RunnerConfig {
  port: number;
  host: string;
  tokenSecret: string;
  backend: RunnerBackendKind;
  dockerBin: string;
  n8nImage: string;
  cpuLimit: number;
  memoryMb: number;
  timeoutMs: number;
  pidsLimit: number;
  maxBodyBytes: number;
  proxyPort: number;
}

export interface RunnerLimits {
  cpuLimit: number;
  memoryMb: number;
  timeoutMs: number;
  pidsLimit: number;
  cpu_limit: number;
  memory_mb: number;
  timeout_ms: number;
  pids_limit: number;
}

export const DEFAULT_RUNNER_PORT = 8099;
export const DEFAULT_RUNNER_BACKEND: RunnerBackendKind = "auto";
export const DEFAULT_DOCKER_BIN = "docker";
export const DEFAULT_N8N_IMAGE = "n8nio/n8n:latest";
export const DEFAULT_RUNNER_CPU_LIMIT = 1;
export const DEFAULT_RUNNER_MEMORY_MB = 512;
export const DEFAULT_RUNNER_TIMEOUT_MS = 30_000;
export const DEFAULT_RUNNER_PIDS_LIMIT = 128;
export const DEFAULT_RUNNER_MAX_BODY_BYTES = 1_048_576;
export const DEFAULT_RUNNER_PROXY_PORT = 18080;

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function positiveNumber(value: unknown, fallback: number, minimum = 0.01): number {
  const text = trimmed(value);
  if (text === "") return fallback;
  const numeric = Number(text);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.max(minimum, numeric);
}

function positiveInt(value: unknown, fallback: number, minimum = 1): number {
  const numeric = positiveNumber(value, fallback, minimum);
  return Math.max(minimum, Math.floor(numeric));
}

export function normalizeRunnerBackend(value: unknown): RunnerBackendKind {
  const key = trimmed(value).toLowerCase();
  if (key === "docker" || key === "local" || key === "auto") return key;
  return DEFAULT_RUNNER_BACKEND;
}

function firstEnv(env: NodeJS.ProcessEnv, keys: readonly string[]): string {
  for (const key of keys) {
    const value = trimmed(env[key]);
    if (value !== "") return value;
  }
  return "";
}

export function loadRunnerConfig(env: NodeJS.ProcessEnv = process.env): RunnerConfig {
  const portText = firstEnv(env, ["KINTSUGI_RUNNER_PORT", "PORT"]);
  const portNumber = Number(portText);
  const port =
    Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535
      ? portNumber
      : DEFAULT_RUNNER_PORT;
  const secret = firstEnv(env, ["KINTSUGI_RUNNER_TOKEN_SECRET", "RUNNER_TOKEN_SECRET"]);
  const backend = normalizeRunnerBackend(
    firstEnv(env, ["KINTSUGI_RUNNER_BACKEND", "KINTSUGI_RUNNER_MODE"]),
  );
  const dockerBin =
    firstEnv(env, ["KINTSUGI_DOCKER_BIN", "KINTSUGI_RUNNER_DOCKER_BIN"]) || DEFAULT_DOCKER_BIN;
  const n8nImage =
    firstEnv(env, ["KINTSUGI_N8N_IMAGE", "KINTSUGI_RUNNER_N8N_IMAGE"]) || DEFAULT_N8N_IMAGE;
  return {
    port,
    host: firstEnv(env, ["KINTSUGI_RUNNER_HOST"]),
    tokenSecret: secret,
    backend,
    dockerBin,
    n8nImage,
    cpuLimit: positiveNumber(
      firstEnv(env, ["KINTSUGI_RUNNER_CPU_LIMIT"]),
      DEFAULT_RUNNER_CPU_LIMIT,
      0.01,
    ),
    memoryMb: positiveInt(
      firstEnv(env, ["KINTSUGI_RUNNER_MEMORY_MB"]),
      DEFAULT_RUNNER_MEMORY_MB,
      16,
    ),
    timeoutMs: positiveInt(
      firstEnv(env, ["KINTSUGI_RUNNER_TIMEOUT_MS"]),
      DEFAULT_RUNNER_TIMEOUT_MS,
      1,
    ),
    pidsLimit: positiveInt(
      firstEnv(env, ["KINTSUGI_RUNNER_PIDS_LIMIT"]),
      DEFAULT_RUNNER_PIDS_LIMIT,
      1,
    ),
    maxBodyBytes: positiveInt(
      firstEnv(env, [
        "KINTSUGI_RUNNER_MAX_BODY_BYTES",
        "KINTSUGI_RUNNER_MAX_BYTES",
        "KINTSUGI_RUNNER_MAX_PAYLOAD_BYTES",
      ]),
      DEFAULT_RUNNER_MAX_BODY_BYTES,
      1,
    ),
    proxyPort: positiveInt(
      firstEnv(env, ["KINTSUGI_RUNNER_PROXY_PORT"]),
      DEFAULT_RUNNER_PROXY_PORT,
      1,
    ),
  };
}

export const resolveRunnerConfig = loadRunnerConfig;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickNumber(record: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const numeric = Number(value.trim().replace(/\s+/g, ""));
      if (Number.isFinite(numeric)) return numeric;
    }
  }
  return null;
}

export function parseMemoryMb(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*([a-z]*)\s*$/i.exec(value);
  if (match === null) return null;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) return null;
  const unit = (match[2] ?? "").toLowerCase();
  if (unit === "gb" || unit === "g") return numeric * 1024;
  if (unit === "kb" || unit === "k") return numeric / 1024;
  return numeric;
}

/** Job caps may only lower the configured maxima. */
export function resolveJobLimits(
  config: RunnerConfig,
  requestedInput?: unknown,
): RunnerLimits {
  const requestedSources: Record<string, unknown>[] = [];
  if (isRecord(requestedInput)) {
    requestedSources.push(requestedInput);
    for (const key of ["limits", "caps", "resources", "quota", "quotas"]) {
      if (isRecord(requestedInput[key])) {
        requestedSources.push(requestedInput[key] as Record<string, unknown>);
      }
    }
  }
  const merged: Record<string, unknown> = {};
  for (const source of [...requestedSources].reverse()) Object.assign(merged, source);
  const requestedCpu = pickNumber(merged, [
    "cpuLimit",
    "cpu_limit",
    "cpus",
    "cpu",
    "cpuCores",
    "cpu_cores",
  ]);
  const requestedMemory = parseMemoryMb(
    merged.memoryMb ?? merged.memory_mb ?? merged.memory ?? merged.memoryLimit ?? merged.memory_limit,
  );
  const requestedTimeout = pickNumber(merged, [
    "timeoutMs",
    "timeout_ms",
    "timeout",
    "maxDurationMs",
    "max_duration_ms",
  ]);
  const requestedPids = pickNumber(merged, [
    "pidsLimit",
    "pids_limit",
    "pids",
    "pidLimit",
    "pid_limit",
  ]);
  const cpuLimit =
    requestedCpu !== null && requestedCpu > 0
      ? Math.min(config.cpuLimit, Math.max(0.01, requestedCpu))
      : config.cpuLimit;
  const memoryMb =
    requestedMemory !== null && requestedMemory > 0
      ? Math.min(config.memoryMb, Math.max(1, Math.floor(requestedMemory)))
      : config.memoryMb;
  const timeoutMs =
    requestedTimeout !== null && requestedTimeout > 0
      ? Math.min(config.timeoutMs, Math.max(1, Math.floor(requestedTimeout)))
      : config.timeoutMs;
  const pidsLimit =
    requestedPids !== null && requestedPids > 0
      ? Math.min(config.pidsLimit, Math.max(1, Math.floor(requestedPids)))
      : config.pidsLimit;
  return {
    cpuLimit,
    memoryMb,
    timeoutMs,
    pidsLimit,
    cpu_limit: cpuLimit,
    memory_mb: memoryMb,
    timeout_ms: timeoutMs,
    pids_limit: pidsLimit,
  };
}
