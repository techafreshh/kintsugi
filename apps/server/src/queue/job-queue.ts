/**
 * Durable Postgres job queue wiring (issue #87): pg-boss lifecycle, queue
 * definitions, and the atomic idempotency-ledger + job-insert enqueue path.
 * Queue tables use the configured admin/admin-like role because pg-boss
 * installs and migrates its own `pgboss` schema; tenant tables stay under
 * `kintsugi_app` elsewhere.
 */
import { randomUUID } from "node:crypto";
import { PgBoss } from "pg-boss";
import type { Db, UpdateQueueOptions } from "pg-boss";
import type { Pool as PgPool } from "pg";
import { createAdminPool } from "../db/pool.js";
import {
  createQueueDefinitions,
  loadQueueRuntimeSettings,
  loadQueueSettings,
  resolveIdempotencyKey,
  SKELETON_QUEUE,
  type EnqueueInput,
  type QueueDefinition,
  type QueueRuntimeSettings,
  type QueueSettings,
} from "./contracts.js";
import { createQueueStore, type QueueQueryResult, type QueueStore } from "./store.js";

export interface JobQueueOptions {
  databaseUrl: string;
  settings?: QueueSettings;
  runtime?: QueueRuntimeSettings;
  env?: NodeJS.ProcessEnv;
  onError?: (error: unknown) => void;
  poolMax?: number;
}

export interface StartQueueOptions {
  attempts?: number;
}

export interface JobQueue {
  readonly boss: PgBoss;
  readonly pool: PgPool;
  readonly store: QueueStore;
  readonly settings: QueueSettings;
  readonly runtime: QueueRuntimeSettings;
  start(options?: StartQueueOptions): Promise<void>;
  stop(): Promise<void>;
  enqueue(input: EnqueueInput): Promise<string | null>;
}

function createTransactionAdapter(client: {
  query(text: string, params?: unknown[]): Promise<QueueQueryResult>;
}): Db {
  return {
    executeSql: async (text: string, values?: unknown[]) => {
      const result = await client.query(text, values);
      return { rows: result.rows };
    },
  };
}

function mutableQueueOptions(definition: QueueDefinition): UpdateQueueOptions {
  const options: UpdateQueueOptions = {};
  if (definition.retryLimit !== undefined) options.retryLimit = definition.retryLimit;
  if (definition.retryDelay !== undefined) options.retryDelay = definition.retryDelay;
  if (definition.retryBackoff !== undefined) options.retryBackoff = definition.retryBackoff;
  if (definition.deadLetter !== undefined) options.deadLetter = definition.deadLetter;
  if (definition.expireInSeconds !== undefined) {
    options.expireInSeconds = definition.expireInSeconds;
  }
  return options;
}

async function ensureQueue(boss: PgBoss, definition: QueueDefinition): Promise<void> {
  const existing = await boss.getQueue(definition.name);
  if (existing === null) {
    const { name, ...options } = definition;
    await boss.createQueue(name, options);
    return;
  }
  const update = mutableQueueOptions(definition);
  if (Object.keys(update).length > 0) {
    await boss.updateQueue(definition.name, update);
  }
}

export function createJobQueue(options: JobQueueOptions): JobQueue {
  const env = options.env ?? process.env;
  const settings = options.settings ?? loadQueueSettings(env);
  const runtime = options.runtime ?? loadQueueRuntimeSettings(env);
  const poolMax = options.poolMax ?? 4;
  const pool = createAdminPool(options.databaseUrl, { max: poolMax });
  pool.on("error", () => undefined);
  const boss = new PgBoss({
    connectionString: options.databaseUrl,
    max: poolMax,
    superviseIntervalSeconds: runtime.superviseIntervalSeconds,
    monitorIntervalSeconds: runtime.monitorIntervalSeconds,
  });
  boss.on("error", (error: unknown) => {
    options.onError?.(error);
  });
  const store = createQueueStore(pool);
  const definitions = createQueueDefinitions(settings, runtime);
  let startPromise: Promise<void> | null = null;
  let stopPromise: Promise<void> | null = null;

  async function start(startOptions: StartQueueOptions = {}): Promise<void> {
    if (startPromise !== null) return startPromise;
    startPromise = (async () => {
      await boss.start({ attempts: startOptions.attempts ?? 1 });
      for (const definition of definitions) {
        await ensureQueue(boss, definition);
      }
    })();
    try {
      await startPromise;
    } catch (error) {
      startPromise = null;
      throw error;
    }
  }

  async function stop(): Promise<void> {
    if (stopPromise !== null) return stopPromise;
    stopPromise = (async () => {
      try {
        await boss.stop({ graceful: true, timeout: 5000 });
      } catch {
        // Shutdown still has to close the admin pool.
      } finally {
        await pool.end().catch(() => undefined);
      }
    })();
    return stopPromise;
  }

  async function enqueue(input: EnqueueInput): Promise<string | null> {
    const idempotencyKey = resolveIdempotencyKey(input);
    const queueName = input.queue ?? SKELETON_QUEUE;
    const jobId = randomUUID();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const claimed = await store.claimIdempotencyKey(client, {
        idempotencyKey,
        queueName,
        jobId,
      });
      if (!claimed) {
        await client.query("ROLLBACK");
        return null;
      }
      const data = { ...(input.data ?? {}), idempotencyKey };
      const sent = await boss.send(queueName, data, {
        id: jobId,
        singletonKey: idempotencyKey,
        db: createTransactionAdapter(client),
        ...(input.startAfter === undefined
          ? {}
          : { startAfter: input.startAfter }),
      });
      if (sent === null) {
        await client.query("ROLLBACK");
        return null;
      }
      await client.query("COMMIT");
      return sent;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original failure.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    boss,
    pool,
    store,
    settings,
    runtime,
    start,
    stop,
    enqueue,
  };
}
