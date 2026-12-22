/**
 * Thin v2 API entrypoint: loads config, composes the app, and serves it.
 * Route handlers live under `src/api/`; dependency wiring lives under
 * `src/runtime/` so the unified receiver shares the same service graph.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadServerConfig } from "./config.js";
import { createLogger } from "./logging/index.js";
import { composeApiDependencies } from "./runtime/compose.js";
import {
  parseSeedDemoSetting,
  seedDemoWorkspace,
} from "./runtime/migrate-seed.js";
import {
  closeServer,
  createStartupShutdownTarget,
  installShutdownHandlers,
} from "./shutdown.js";

export interface StartApiOptions {
  signal?: AbortSignal;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function noopDrain(): Promise<void> {
  return Promise.resolve();
}

export async function startApi(
  env: NodeJS.ProcessEnv = process.env,
  options: StartApiOptions = {},
): Promise<() => Promise<void>> {
  const config = loadServerConfig(env);
  const logger = createLogger({ service: "api" });
  const { signal } = options;
  if (signal?.aborted) return noopDrain;
  if (parseSeedDemoSetting(env)) {
    try {
      await seedDemoWorkspace({
        databaseUrl: config.databaseUrl,
        logger,
        signal,
      });
    } catch (error) {
      if (signal?.aborted) return noopDrain;
      logger.warn(`kintsugi demo workspace seed skipped: ${errorMessage(error)}`, {
        error: errorMessage(error),
      });
    }
  }
  if (signal?.aborted) return noopDrain;
  const { appOptions, queue, pool, telemetry } = composeApiDependencies({
    env,
    logger,
  });
  const app = createApp(appOptions);
  const server = serve({ fetch: app.fetch, port: config.port });
  void queue.start().catch((error: unknown) => {
    logger.error(`kintsugi queue start failed: ${errorMessage(error)}`, {
      error: errorMessage(error),
    });
  });
  logger.info(`kintsugi api listening on :${config.port}`, { port: config.port });
  let stopPromise: Promise<void> | null = null;
  return () => {
    if (stopPromise !== null) return stopPromise;
    stopPromise = (async () => {
      await closeServer(server);
      await telemetry.flush().catch(() => undefined);
      await queue.stop().catch(() => undefined);
      await pool.end().catch(() => undefined);
    })();
    return stopPromise;
  };
}

/** Direct-execution guard that survives bin symlinks (mirrors `src/cli.ts`). */
function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  const logger = createLogger({ service: "api" });
  const lifecycle = createStartupShutdownTarget();
  installShutdownHandlers(lifecycle, {
    onSignal: (signal) => logger.info(`kintsugi api stopping (${signal})`),
    onError: (error) => {
      logger.error(`kintsugi api shutdown failed: ${errorMessage(error)}`, {
        error: errorMessage(error),
      });
    },
  });
  startApi(process.env, { signal: lifecycle.signal }).then(
    (stop) => lifecycle.ready(stop),
    (error: unknown) => {
      lifecycle.failed();
      if (lifecycle.requested) return;
      logger.error(`kintsugi api startup failed: ${errorMessage(error)}`, {
        error: errorMessage(error),
      });
      process.exit(1);
    },
  );
}
