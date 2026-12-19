/**
 * Thin v2 worker entrypoint (issue #87): loads config, starts the durable
 * queue, and registers consumers. All job logic lives under
 * `src/worker/handlers/`; no HTTP app or route is imported here.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { loadServerConfig } from "../config.js";
import {
  createJobQueue,
  loadQueueSettings,
  type JobQueue,
  type QueueSettings,
} from "../queue/index.js";
import {
  CAPTURE_QUEUE,
  DEAD_LETTER_QUEUE,
  SKELETON_QUEUE,
} from "../queue/contracts.js";
import { createConsumers } from "./handlers/index.js";

export interface WorkerHandle {
  queue: JobQueue;
  stop: () => Promise<void>;
}

export interface WorkerOptions {
  settings?: QueueSettings;
  startAttempts?: number;
}

function queueErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function startWorker(
  env: NodeJS.ProcessEnv = process.env,
  options: WorkerOptions = {},
): Promise<WorkerHandle> {
  const config = loadServerConfig(env);
  const settings = options.settings ?? loadQueueSettings(env);
  const queue = createJobQueue({
    databaseUrl: config.databaseUrl,
    settings,
    onError: (error) => {
      console.error(`kintsugi queue error: ${queueErrorMessage(error)}`);
    },
  });
  let stopPromise: Promise<void> | null = null;
  const stop = (): Promise<void> => {
    if (stopPromise === null) stopPromise = queue.stop();
    return stopPromise;
  };
  try {
    await queue.start({ attempts: options.startAttempts ?? 10 });
    for (const consumer of createConsumers(queue.store)) {
      await queue.boss.work(consumer.queue, consumer.options, consumer.handler);
    }
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  }
  return { queue, stop };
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
  let handle: WorkerHandle | undefined;
  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`kintsugi worker stopping (${signal})`);
    Promise.resolve(handle?.stop()).then(
      () => process.exit(0),
      (error: unknown) => {
        console.error(`kintsugi worker stop failed: ${queueErrorMessage(error)}`);
        process.exit(1);
      },
    );
  };
  startWorker().then(
    (started) => {
      handle = started;
      process.once("SIGINT", () => shutdown("SIGINT"));
      process.once("SIGTERM", () => shutdown("SIGTERM"));
      console.log(
        `kintsugi worker ready (queues: ${SKELETON_QUEUE}, ${DEAD_LETTER_QUEUE}, ${CAPTURE_QUEUE})`,
      );
    },
    (error: unknown) => {
      console.error(`kintsugi worker failed: ${queueErrorMessage(error)}`);
      process.exitCode = 1;
    },
  );
}
