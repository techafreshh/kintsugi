/**
 * Unified receiver runtime (issue #339): boots Postgres (external or embedded),
 * applies migrations + optional demo seed, starts the v2 API queue and durable
 * worker in-process, and serves the v2 API/health/metrics/hooks routes alongside
 * the injected legacy receiver app on one port.
 */
import { randomBytes } from "node:crypto";
import { serve } from "@hono/node-server";
import { METRICS_PATH } from "@kintsugi/shared";
import type { Pool as PgPool } from "pg";
import { createApp } from "../app.js";
import { loadServerConfig } from "../config.js";
import { createLogger, type Logger } from "../logging/index.js";
import type { JobQueue } from "../queue/index.js";
import { closeServer } from "../shutdown.js";
import type { Telemetry } from "../tracing/telemetry.js";
import { applyTraceHeaders, startHttpTrace } from "../tracing/http.js";
import { startWorker, type WorkerHandle } from "../worker/main.js";
import { composeApiDependencies } from "./compose.js";
import { ensureRuntimeDatabase } from "./embedded-postgres.js";
import {
  parseSeedDemoSetting,
  prepareRuntimeDatabase,
} from "./migrate-seed.js";

export interface FetchApp {
  fetch(request: Request): Response | Promise<Response>;
}

export interface UnifiedRuntimeOptions {
  fallbackApp?: FetchApp;
  port?: number;
  onStop?: () => void | Promise<void>;
  logger?: Logger;
}

export interface UnifiedRuntimeHandle {
  port: number;
  databaseUrl: string;
  embedded: boolean;
  stop(): Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** True for routes owned by the v2 app; everything else is legacy/static. */
export function isV2Path(path: string): boolean {
  return (
    path === "/healthz" ||
    path === METRICS_PATH ||
    path === "/api" ||
    path.startsWith("/api/") ||
    path.startsWith("/hooks/")
  );
}

export interface UnifiedTraceOptions {
  telemetry?: Telemetry;
  logger?: Logger;
}

export function createUnifiedDispatcher(
  v2App: FetchApp,
  fallbackApp?: FetchApp,
  traceOptions?: UnifiedTraceOptions,
): FetchApp {
  return {
    async fetch(request: Request): Promise<Response> {
      const path = new URL(request.url).pathname;
      if (isV2Path(path) || fallbackApp === undefined) {
        return v2App.fetch(request);
      }
      if (traceOptions?.telemetry === undefined) {
        return fallbackApp.fetch(request);
      }
      const trace = startHttpTrace(
        traceOptions.telemetry,
        { method: request.method, path, headers: request.headers },
        traceOptions.logger,
      );
      const response = await trace.run(
        () => fallbackApp.fetch(request),
        (result) => result?.status,
      );
      return applyTraceHeaders(response, trace.responseHeaders);
    },
  };
}

export async function startUnifiedRuntime(
  env: NodeJS.ProcessEnv = process.env,
  options: UnifiedRuntimeOptions = {},
): Promise<UnifiedRuntimeHandle> {
  const config = loadServerConfig(env);
  const logger = options.logger ?? createLogger({ service: "runtime" });
  const database = await ensureRuntimeDatabase(env, config.databaseUrl, logger);
  let queue: JobQueue | null = null;
  let pool: PgPool | null = null;
  let worker: WorkerHandle | null = null;
  let server: ReturnType<typeof serve> | null = null;
  try {
    const runtimeEnv: NodeJS.ProcessEnv = {
      ...env,
      DATABASE_URL: database.databaseUrl,
    };
    if ((runtimeEnv.KINTSUGI_ENCRYPTION_KEY ?? "").trim() === "") {
      // One process-scoped key shared by the API and worker dependencies.
      runtimeEnv.KINTSUGI_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    }
    await prepareRuntimeDatabase({
      databaseUrl: database.databaseUrl,
      seedDemo: parseSeedDemoSetting(env),
      logger,
    });
    const composed = composeApiDependencies({ env: runtimeEnv, logger });
    queue = composed.queue;
    pool = composed.pool;
    const v2App = createApp(composed.appOptions);
    try {
      await queue.start({ attempts: 10 });
    } catch (error) {
      logger.error(`kintsugi runtime queue start failed: ${errorMessage(error)}`, {
        error: errorMessage(error),
      });
    }
    try {
      worker = await startWorker(runtimeEnv);
    } catch (error) {
      logger.error(`kintsugi runtime worker start failed: ${errorMessage(error)}`, {
        error: errorMessage(error),
      });
    }
    const dispatcher = createUnifiedDispatcher(v2App, options.fallbackApp, {
      telemetry: composed.telemetry,
      logger,
    });
    const port = options.port ?? config.port;
    server = serve({ fetch: dispatcher.fetch, port });
    logger.info(`kintsugi runtime listening on :${port}`, {
      port,
      database_mode: database.embedded ? "embedded" : "external",
    });
    const listeningServer = server;
    let stopPromise: Promise<void> | null = null;
    const stop = (): Promise<void> => {
      if (stopPromise !== null) return stopPromise;
      stopPromise = (async () => {
        const errors: unknown[] = [];
        const collect = async (
          operation: () => Promise<void> | void,
        ): Promise<void> => {
          try {
            await operation();
          } catch (error) {
            errors.push(error);
          }
        };
        await Promise.all([
          collect(() => closeServer(listeningServer)),
          collect(() => worker?.stop() ?? Promise.resolve()),
          collect(() => queue?.stop() ?? Promise.resolve()),
        ]);
        await collect(() => composed.telemetry.flush());
        await collect(() => pool?.end() ?? Promise.resolve());
        await collect(() => database.stop());
        await collect(() => options.onStop?.());
        if (errors.length > 0) throw errors[0];
      })();
      return stopPromise;
    };
    return {
      port,
      databaseUrl: database.databaseUrl,
      embedded: database.embedded,
      stop,
    };
  } catch (error) {
    if (server !== null) await closeServer(server).catch(() => undefined);
    if (worker !== null) await worker.stop().catch(() => undefined);
    if (queue !== null) await queue.stop().catch(() => undefined);
    if (pool !== null) await pool.end().catch(() => undefined);
    await database.stop().catch(() => undefined);
    throw error;
  }
}
