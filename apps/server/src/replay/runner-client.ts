/**
 * Customer-side runner client (issue #99): loads env configuration, signs
 * short-lived HS256 replay job tokens (re-exported from `runner-token.ts`),
 * and dispatches signed HTTP jobs to the standalone runner binary. This module
 * is framework-, SQL-, filesystem-, and container-runtime-free.
 */
import type { ReplayReportInput } from "./report.js";
import { RunnerClientError } from "./runner-errors.js";
import { normalizeRunnerJob } from "./runner-job-normalize.js";
import {
  canonicalJson,
  createRunnerJobToken,
  createRunnerToken,
  parseRunnerJobToken,
  runnerJobDigest,
  signJobToken,
  signReplayJobToken,
  signRunnerJobToken,
  verifyRunnerJobToken,
  verifyRunnerToken,
  type RunnerJobTokenOptions,
  type RunnerJobTokenVerification,
  type RunnerTokenClaims,
  type RunnerTokenFailureReason,
  type RunnerTokenVerifyOptions,
  type RejectedRunnerJobToken,
  type VerifiedRunnerJobToken,
} from "./runner-token.js";

export {
  canonicalJson,
  createRunnerJobToken,
  createRunnerToken,
  parseRunnerJobToken,
  runnerJobDigest,
  signJobToken,
  signReplayJobToken,
  signRunnerJobToken,
  verifyRunnerJobToken,
  verifyRunnerToken,
  type RunnerJobTokenOptions,
  type RunnerJobTokenVerification,
  type RunnerTokenClaims,
  type RunnerTokenFailureReason,
  type RunnerTokenVerifyOptions,
  type RejectedRunnerJobToken,
  type VerifiedRunnerJobToken,
};
export { RunnerClientError, type RunnerClientErrorCode } from "./runner-errors.js";
export {
  normalizeRunnerJob,
  normalizeRunnerJobPayload,
} from "./runner-job-normalize.js";

export const DEFAULT_RUNNER_REQUEST_TIMEOUT_MS = 60_000;

type UnknownRecord = Record<string, unknown>;

export interface RunnerClientConfig {
  url: string;
  baseUrl: string;
  tokenSecret: string;
  secret: string;
  tokenTtlSeconds: number;
  ttlSeconds: number;
  requestTimeoutMs: number;
  timeoutMs: number;
}

export interface RunnerClientOptions extends Partial<RunnerClientConfig> {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  now?: () => Date | number | string;
  clock?: () => Date | number | string;
  detached?: boolean;
  path?: string;
  endpoint?: string;
  headers?: Record<string, string>;
}

export interface RunnerReport extends UnknownRecord, ReplayReportInput {
  outcome?: "passed" | "failed" | "error" | string;
  nodeResults?: unknown;
  node_results?: unknown;
  nodes?: unknown;
  violations?: number;
  mockedCalls?: number;
  mocked_calls?: number;
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parsePositiveInt(value: unknown, fallback: number): number {
  const text = trimmed(value);
  if (text === "") return fallback;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

export function loadRunnerClientConfig(
  env: NodeJS.ProcessEnv = process.env,
): RunnerClientConfig {
  const url = trimmed(env.KINTSUGI_RUNNER_URL).replace(/\/+$/, "");
  const secret = trimmed(env.KINTSUGI_RUNNER_TOKEN_SECRET);
  const ttlSeconds = parsePositiveInt(
    env.KINTSUGI_RUNNER_TOKEN_TTL_SECONDS,
    300,
  );
  const timeoutMs = parsePositiveInt(
    env.KINTSUGI_RUNNER_REQUEST_TIMEOUT_MS,
    DEFAULT_RUNNER_REQUEST_TIMEOUT_MS,
  );
  return {
    url,
    baseUrl: url,
    tokenSecret: secret,
    secret,
    tokenTtlSeconds: ttlSeconds,
    ttlSeconds,
    requestTimeoutMs: timeoutMs,
    timeoutMs,
  };
}

export const resolveRunnerClientConfig = loadRunnerClientConfig;

function normalizeUrl(value: unknown): string {
  return trimmed(value).replace(/\/+$/, "");
}

function endpointFor(baseUrl: string, options: RunnerClientOptions): string {
  const explicit = trimmed(options.endpoint) || trimmed(options.path);
  if (explicit !== "") {
    if (/^https?:\/\//i.test(explicit)) return explicit;
    return `${baseUrl}/${explicit.replace(/^\/+/, "")}`;
  }
  if (/\/(?:jobs|run|replay)$/i.test(baseUrl)) return baseUrl;
  return `${baseUrl}/jobs`;
}

async function safeResponseBody(response: Response): Promise<unknown> {
  try {
    const text = await response.text();
    if (text.trim() === "") return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text.slice(0, 500);
    }
  } catch {
    return null;
  }
}

export interface RunnerClient {
  readonly url: string;
  signToken(job: unknown, options?: RunnerJobTokenOptions): string;
  createToken(job: unknown, options?: RunnerJobTokenOptions): string;
  run(
    job: unknown,
    options?: RunnerJobTokenOptions & { token?: string; path?: string },
  ): Promise<RunnerReport>;
  runJob(job: unknown, options?: RunnerJobTokenOptions & { token?: string }): Promise<RunnerReport>;
  execute(job: unknown, options?: RunnerJobTokenOptions & { token?: string }): Promise<RunnerReport>;
  submit(job: unknown, options?: RunnerJobTokenOptions & { token?: string }): Promise<RunnerReport>;
  replay(job: unknown, options?: RunnerJobTokenOptions & { token?: string }): Promise<RunnerReport>;
  dispatch(job: unknown, options?: RunnerJobTokenOptions & { token?: string }): Promise<RunnerReport>;
  postJob(job: unknown, options?: RunnerJobTokenOptions & { token?: string }): Promise<RunnerReport>;
  request(job: unknown, options?: RunnerJobTokenOptions & { token?: string }): Promise<RunnerReport>;
}

export function createRunnerClient(
  input: RunnerClientOptions = {},
): RunnerClient {
  const envConfig = loadRunnerClientConfig(input.env ?? process.env);
  const url = normalizeUrl(input.url ?? input.baseUrl ?? envConfig.url);
  const secret = trimmed(input.tokenSecret ?? input.secret) || envConfig.tokenSecret;
  const requestedTtl = Number(input.tokenTtlSeconds ?? input.ttlSeconds);
  const ttlSeconds = Number.isFinite(requestedTtl) && requestedTtl > 0
    ? requestedTtl
    : envConfig.tokenTtlSeconds;
  const requestedTimeout = Number(input.requestTimeoutMs ?? input.timeoutMs);
  const timeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
    ? requestedTimeout
    : envConfig.requestTimeoutMs;
  const config: RunnerClientConfig = {
    url,
    baseUrl: url,
    tokenSecret: secret,
    secret,
    tokenTtlSeconds: ttlSeconds,
    ttlSeconds,
    requestTimeoutMs: timeoutMs,
    timeoutMs,
  };
  const fetchImpl = input.fetch ?? globalThis.fetch;
  const clock = input.clock ?? input.now;

  function signToken(job: unknown, options: RunnerJobTokenOptions = {}): string {
    return signRunnerJobToken(job, {
      ...options,
      secret: options.secret ?? options.tokenSecret ?? config.tokenSecret,
      tokenSecret: options.tokenSecret ?? options.secret ?? config.tokenSecret,
      ttlSeconds: options.ttlSeconds ?? options.ttl ?? config.tokenTtlSeconds,
      clock: options.clock ?? clock,
      now: options.now,
      detached: options.detached ?? input.detached,
    });
  }

  async function run(
    job: unknown,
    options: RunnerJobTokenOptions & { token?: string; path?: string } = {},
  ): Promise<RunnerReport> {
    if (config.url === "") {
      throw new RunnerClientError("runner URL is not configured", {
        code: "missing_url",
        status: null,
      });
    }
    if (typeof fetchImpl !== "function") {
      throw new RunnerClientError("runner fetch is unavailable", {
        code: "network_error",
        status: null,
      });
    }
    const normalizedJob = normalizeRunnerJob(job);
    const token =
      options.token && options.token.trim() !== ""
        ? options.token.trim()
        : signToken(normalizedJob, options);
    const endpoint = endpointFor(config.url, {
      ...input,
      ...(options.path !== undefined ? { path: options.path } : {}),
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          ...(input.headers ?? {}),
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ job: normalizedJob, token }),
        signal: controller.signal,
      });
    } catch (error) {
      const aborted =
        error instanceof Error &&
        (error.name === "AbortError" || /abort/i.test(error.message));
      if (aborted) {
        throw new RunnerClientError("runner request timed out", {
          code: "timeout",
          status: null,
        });
      }
      const message = error instanceof Error ? error.message : "runner request failed";
      throw new RunnerClientError(
        message.replaceAll(token, "[token]").replaceAll(config.tokenSecret, "[secret]"),
        { code: "network_error", status: null },
      );
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      const body = await safeResponseBody(response);
      const code = response.status === 401 ? "unauthorized" : "http_error";
      throw new RunnerClientError(
        `runner request failed with status ${response.status}`,
        { code, status: response.status, body },
      );
    }
    let parsed: unknown;
    try {
      const text = await response.text();
      parsed = text.trim() === "" ? {} : (JSON.parse(text) as unknown);
    } catch {
      throw new RunnerClientError("runner returned invalid JSON", {
        code: "invalid_response",
        status: response.status,
      });
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new RunnerClientError("runner returned an invalid report", {
        code: "invalid_response",
        status: response.status,
      });
    }
    return parsed as RunnerReport;
  }

  return {
    url: config.url,
    signToken,
    createToken: signToken,
    run,
    runJob: run,
    execute: run,
    submit: run,
    replay: run,
    dispatch: run,
    postJob: run,
    request: run,
  };
}

export const createRunnerHttpClient = createRunnerClient;

export async function runRunnerJob(
  config: RunnerClientOptions,
  job: unknown,
  options: RunnerJobTokenOptions = {},
): Promise<RunnerReport> {
  return createRunnerClient(config).run(job, options);
}

export const postRunnerJob = runRunnerJob;
