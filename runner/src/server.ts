/**
 * Standalone runner HTTP server (issue #99): `GET /healthz` and bounded
 * signed-job endpoints (`POST /jobs` plus `/run` and `/replay` aliases).
 * Token verification happens before job normalization or backend execution.
 */
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { CommandRunnerLike } from "./command-runner.js";
import { loadRunnerConfig, type RunnerConfig } from "./config.js";
import { normalizeRunnerJob, RunnerJobError } from "./job.js";
import { createRunner, type Runner } from "./runner.js";
import { verifyRunnerJobToken } from "./token.js";

type UnknownRecord = Record<string, unknown>;

export interface RunnerServerOptions {
  config?: Partial<RunnerConfig>;
  env?: NodeJS.ProcessEnv;
  runner?: Runner;
  backend?: unknown;
  backendKind?: string;
  backendName?: string;
  commandRunner?: CommandRunnerLike;
  clock?: () => Date | number | string;
}

const JOB_PATHS = new Set([
  "/jobs",
  "/run",
  "/replay",
  "/job",
  "/execute",
  "/replay/run",
]);

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(text),
  });
  response.end(text);
}

function readBoundedBody(
  request: IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; reason: "too_large" }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      request.off("data", onData);
      request.off("end", onEnd);
    };
    const finish = (
      result: { ok: true; text: string } | { ok: false; reason: "too_large" },
    ): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    const declared = Number(request.headers["content-length"]);
    if (Number.isFinite(declared) && declared > maxBytes) {
      request.resume();
      finish({ ok: false, reason: "too_large" });
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    function onData(chunk: Buffer): void {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        chunks.length = 0;
        request.resume();
        finish({ ok: false, reason: "too_large" });
        return;
      }
      chunks.push(chunk);
    }
    function onEnd(): void {
      finish({ ok: true, text: Buffer.concat(chunks).toString("utf8") });
    }
    function onError(error: Error): void {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    }
    request.on("data", onData);
    request.on("end", onEnd);
    request.on("error", onError);
  });
}

function extractBearer(value: string | string[] | undefined): string | null {
  if (value === undefined) return null;
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const match = /^(?:Bearer|Token)\s+(.+)$/i.exec(trimmed);
  return match !== null ? (match[1] ?? "").trim() : trimmed;
}

function headerToken(request: IncomingMessage): string | null {
  const auth = extractBearer(request.headers.authorization);
  if (auth !== null && auth !== "") return auth;
  for (const name of ["x-kintsugi-runner-token", "x-runner-token", "x-job-token"]) {
    const value = request.headers[name];
    const raw = Array.isArray(value) ? value[0] : value;
    if (typeof raw === "string" && raw.trim() !== "") return raw.trim();
  }
  return null;
}

function tokenFields(record: UnknownRecord): string | null {
  for (const key of [
    "token",
    "jobToken",
    "job_token",
    "runnerToken",
    "runner_token",
  ]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

function isJobLike(record: UnknownRecord): boolean {
  return [
    "workflow",
    "patchedWorkflow",
    "patched_workflow",
    "payload",
    "cassette",
    "assertions",
    "limits",
    "jobId",
    "job_id",
    "replayId",
    "replay_id",
  ].some((key) => Object.hasOwn(record, key));
}

function suppliedJobFromBody(parsed: unknown): unknown {
  if (parsed === null || parsed === undefined) return undefined;
  if (typeof parsed === "string") return undefined;
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed !== "object") return undefined;
  const record = parsed as UnknownRecord;
  if (record.job !== undefined) {
    if (typeof record.job === "string") return undefined;
    return record.job;
  }
  if (tokenFields(record) !== null) {
    if (isJobLike(record)) {
      const copy: UnknownRecord = { ...record };
      for (const key of [
        "token",
        "jobToken",
        "job_token",
        "runnerToken",
        "runner_token",
      ]) {
        delete copy[key];
      }
      return copy;
    }
    return undefined;
  }
  return record;
}

export function createRunnerHttpServer(
  options: RunnerServerOptions = {},
): {
  server: Server;
  runner: Runner;
  config: RunnerConfig;
  drain: () => Promise<void>;
} {
  const env = options.env ?? process.env;
  const config: RunnerConfig = {
    ...loadRunnerConfig(env),
    ...(options.config ?? {}),
    ...(options.backendKind !== undefined || options.backendName !== undefined
      ? { backend: (options.backendKind ?? options.backendName) as RunnerConfig["backend"] }
      : {}),
  };
  const runner =
    options.runner ??
    createRunner({
      env,
      config,
      backend: options.backend as never,
      commandRunner: options.commandRunner,
      clock: options.clock,
    });

  const activeRequests = new Set<Promise<void>>();
  const server = createServer((request, response) => {
    const handled = (async () => {
      try {
        const parsedUrl = new URL(
          request.url ?? "/",
          "http://127.0.0.1",
        );
        const pathname =
          parsedUrl.pathname.length > 1 && parsedUrl.pathname.endsWith("/")
            ? parsedUrl.pathname.replace(/\/+$/, "")
            : parsedUrl.pathname;
        const method = (request.method ?? "GET").toUpperCase();
        if (pathname === "/healthz" && (method === "GET" || method === "HEAD")) {
          if (method === "HEAD") {
            response.writeHead(200, { "content-type": "application/json" });
            response.end();
          } else {
            sendJson(response, 200, { ok: true });
          }
          return;
        }
        if (!JOB_PATHS.has(pathname)) {
          sendJson(response, 404, { error: "not_found" });
          return;
        }
        if (method !== "POST") {
          sendJson(response, 405, { error: "method_not_allowed" });
          return;
        }
        const authHeaderToken = headerToken(request);
        if (authHeaderToken !== null) {
          const preflight = verifyRunnerJobToken(authHeaderToken, {
            secret: config.tokenSecret,
          });
          if (!preflight.ok && preflight.reason !== "missing_job") {
            request.resume();
            const status = preflight.status === 400 ? 400 : 401;
            sendJson(response, status, {
              error: status === 401 ? "unauthorized" : "invalid_request",
              reason: preflight.reason,
              status,
            });
            return;
          }
        }
        const bodyRead = await readBoundedBody(request, config.maxBodyBytes);
        if (!bodyRead.ok) {
          sendJson(response, 413, { error: "payload_too_large" });
          return;
        }
        let parsedBody: unknown;
        let bodyToken: string | null = null;
        let suppliedJob: unknown;
        if (bodyRead.text.trim() !== "") {
          const rawBody = bodyRead.text.trim();
          try {
            parsedBody = JSON.parse(rawBody) as unknown;
          } catch {
            if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(rawBody)) {
              parsedBody = rawBody;
            } else {
              sendJson(response, 400, { error: "invalid_request", reason: "invalid_json" });
              return;
            }
          }
          if (typeof parsedBody === "string") {
            bodyToken = parsedBody.trim();
            suppliedJob = undefined;
          } else if (Array.isArray(parsedBody)) {
            suppliedJob = parsedBody;
          } else if (typeof parsedBody === "object" && parsedBody !== null) {
            const record = parsedBody as UnknownRecord;
            bodyToken = tokenFields(record);
            suppliedJob = suppliedJobFromBody(parsedBody);
          } else {
            suppliedJob = parsedBody;
          }
        }
        const token =
          authHeaderToken ??
          bodyToken ??
          parsedUrl.searchParams.get("token") ??
          parsedUrl.searchParams.get("jobToken");
        if (token === null || token.trim() === "") {
          sendJson(response, 401, {
            error: "unauthorized",
            reason: "missing_token",
            status: 401,
          });
          return;
        }
        const verification = verifyRunnerJobToken(token, {
          secret: config.tokenSecret,
          job: suppliedJob,
        });
        if (!verification.ok) {
          const status = verification.status === 400 ? 400 : 401;
          sendJson(response, status, {
            error: status === 401 ? "unauthorized" : "invalid_request",
            reason: verification.reason,
            status,
          });
          return;
        }
        let job;
        try {
          job = normalizeRunnerJob(verification.job);
        } catch (error) {
          const reason = error instanceof RunnerJobError ? error.reason : "invalid_job";
          sendJson(response, 400, {
            error: "invalid_request",
            reason,
            message: error instanceof Error ? error.message : undefined,
          });
          return;
        }
        const report = await runner.run(job);
        sendJson(response, 200, report);
      } catch (error) {
        const message = error instanceof Error ? error.message : "internal_error";
        if (!response.headersSent) {
          sendJson(response, 500, { error: "internal_error", message });
        }
      }
    })();
    activeRequests.add(handled);
    const remove = (): void => {
      activeRequests.delete(handled);
    };
    void handled.then(remove, remove);
  });
  const drain = async (): Promise<void> => {
    while (activeRequests.size > 0) {
      await Promise.all([...activeRequests]);
    }
  };
  return { server, runner, config, drain };
}

export interface RunningRunnerServer {
  server: Server;
  runner: Runner;
  config: RunnerConfig;
  port: number;
  url: string;
  close(): Promise<void>;
}

export async function startRunnerServer(
  options: RunnerServerOptions & { port?: number; host?: string } = {},
): Promise<RunningRunnerServer> {
  const { server, runner, config, drain } = createRunnerHttpServer(options);
  const port = options.port ?? config.port;
  const host = options.host ?? config.host;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    const done = (): void => {
      server.off("error", reject);
      resolve();
    };
    if (host !== "") server.listen(port, host, done);
    else server.listen(port, done);
  });
  const address = server.address();
  const boundPort = typeof address === "object" && address !== null ? address.port : port;
  return {
    server,
    runner,
    config,
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    close: async () => {
      const closed = new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      server.closeIdleConnections?.();
      await drain();
      server.closeIdleConnections?.();
      await closed;
    },
  };
}

export const createRunnerServer = createRunnerHttpServer;
export const listenRunnerServer = startRunnerServer;
