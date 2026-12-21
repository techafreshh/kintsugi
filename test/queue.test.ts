import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool } from "../apps/server/src/db/pool.js";
import {
  CAPTURE_QUEUE,
  DEAD_LETTER_QUEUE,
  DEFAULT_EXPIRE_IN_SECONDS,
  DEFAULT_MONITOR_INTERVAL_SECONDS,
  DEFAULT_SUPERVISE_INTERVAL_SECONDS,
  REPLAY_QUEUE,
  SKELETON_QUEUE,
  VERIFY_PROD_QUEUE,
  buildIdempotencyKey,
  createQueueDefinitions,
  loadQueueRuntimeSettings,
  loadQueueSettings,
  resolveIdempotencyKey,
} from "../apps/server/src/queue/contracts.js";
import { createQueueStore, type QueueStore } from "../apps/server/src/queue/store.js";
import { createReplayEnqueuer } from "../apps/server/src/replay/index.js";
import { createDeadLetterHandler } from "../apps/server/src/worker/handlers/dead-letter.js";
import { createSkeletonHandler } from "../apps/server/src/worker/handlers/skeleton.js";
import type { MetadataJob } from "../apps/server/src/worker/handlers/types.js";
import { startWorker, type WorkerHandle } from "../apps/server/src/worker/main.js";

/**
 * Durable queue contract (issue #87): static architecture/migration checks,
 * pure key/settings/handler unit coverage, and a live Postgres suite proving
 * atomic duplicate enqueue, retry/backoff exhaustion, dead-letter records,
 * idempotent side effects, and the unchanged `/healthz` contract.
 */

const rootPackage = JSON.parse(readFileSync("package.json", "utf8")) as {
  scripts?: Record<string, string>;
};
const serverPackage = JSON.parse(readFileSync("apps/server/package.json", "utf8")) as {
  dependencies?: Record<string, string>;
};
const migrationSql = readFileSync("apps/server/migrations/0004_queue.sql", "utf8");

describe("queue architecture and migration contract", () => {
  it("exposes npm run worker and the pg-boss dependency", () => {
    expect(rootPackage.scripts?.worker).toBe("node apps/server/dist/worker/main.js");
    expect(serverPackage.dependencies?.["pg-boss"]).toMatch(/^\^12\./);
  });

  it("keeps queue wiring under src/queue and handlers under src/worker/handlers", () => {
    const expected = [
      "apps/server/src/queue/contracts.ts",
      "apps/server/src/queue/store.ts",
      "apps/server/src/queue/job-queue.ts",
      "apps/server/src/queue/index.ts",
      "apps/server/src/worker/main.ts",
      "apps/server/src/worker/handlers/types.ts",
      "apps/server/src/worker/handlers/skeleton.ts",
      "apps/server/src/worker/handlers/dead-letter.ts",
      "apps/server/src/worker/handlers/index.ts",
    ];
    for (const file of expected) {
      expect(existsSync(file), file).toBe(true);
    }
    const workerMain = readFileSync("apps/server/src/worker/main.ts", "utf8");
    expect(workerMain).not.toMatch(/from\s+["'](?:hono|@hono)/);
    expect(workerMain).not.toMatch(/\/api\//);
    expect(workerMain).toContain("createConsumers");
  });

  it("creates unscoped queue tables with uniqueness and no app-role grants", () => {
    expect(migrationSql).toMatch(/CREATE TABLE IF NOT EXISTS queue_idempotency/i);
    expect(migrationSql).toMatch(/idempotency_key\s+text\s+PRIMARY KEY/i);
    expect(migrationSql).toMatch(/job_id\s+uuid\s+NOT NULL\s+UNIQUE/i);
    expect(migrationSql).toMatch(/CREATE TABLE IF NOT EXISTS dead_letter_jobs/i);
    expect(migrationSql).toMatch(/job_id\s+uuid\s+NOT NULL\s+UNIQUE/i);
    expect(migrationSql).toMatch(/job_name\s+text\s+NOT NULL/i);
    expect(migrationSql).toMatch(/failure_count\s+integer\s+NOT NULL/i);
    expect(migrationSql).toMatch(/retry_count\s+integer\s+NOT NULL/i);
    expect(migrationSql).toMatch(
      /CREATE TABLE IF NOT EXISTS queue_side_effects[\s\S]*idempotency_key\s+text\s+NOT NULL\s+UNIQUE/i,
    );
    expect(migrationSql).not.toMatch(/ENABLE ROW LEVEL SECURITY/i);
    expect(migrationSql).not.toMatch(/GRANT[\s\S]*kintsugi_app/i);
  });
});

describe("queue contracts", () => {
  it("builds the canonical failure_id:stage:attempt key and trims parts", () => {
    expect(buildIdempotencyKey(" failure-1 ", " diagnose ", 0)).toBe("failure-1:diagnose:0");
    expect(buildIdempotencyKey("f", "replay", 3)).toBe("f:replay:3");
    expect(() => buildIdempotencyKey(" ", "stage", 0)).toThrow(/failureId/);
    expect(() => buildIdempotencyKey("f", " ", 0)).toThrow(/stage/);
    expect(() => buildIdempotencyKey("f", "stage", -1)).toThrow(/attempt/);
    expect(() => buildIdempotencyKey("f", "stage", 1.5)).toThrow(/attempt/);
  });

  it("resolves explicit keys or composite fields and rejects missing ones", () => {
    expect(resolveIdempotencyKey({ idempotencyKey: "  explicit-key  " })).toBe("explicit-key");
    expect(
      resolveIdempotencyKey({ failureId: "f1", stage: "diagnose", attempt: 2 }),
    ).toBe("f1:diagnose:2");
    expect(() => resolveIdempotencyKey({})).toThrow(/idempotencyKey/);
    expect(() => resolveIdempotencyKey({ failureId: "f1", stage: "diagnose" })).toThrow(
      /idempotencyKey/,
    );
  });

  it("loads retry settings with defaults and ignores blank or invalid values", () => {
    expect(loadQueueSettings({})).toEqual({
      retryLimit: 2,
      retryDelaySeconds: 1,
      retryBackoff: true,
    });
    expect(
      loadQueueSettings({
        QUEUE_RETRY_LIMIT: " 1 ",
        QUEUE_RETRY_DELAY_SECONDS: "0",
        QUEUE_RETRY_BACKOFF: "FALSE",
      }),
    ).toEqual({ retryLimit: 1, retryDelaySeconds: 0, retryBackoff: false });
    expect(
      loadQueueSettings({
        QUEUE_RETRY_LIMIT: "nope",
        QUEUE_RETRY_DELAY_SECONDS: "-4",
        QUEUE_RETRY_BACKOFF: "invalid",
      }),
    ).toEqual({ retryLimit: 2, retryDelaySeconds: 1, retryBackoff: true });
  });

  it("loads runtime expiry and supervise/monitor cadence with defaults and fallbacks", () => {
    expect(loadQueueRuntimeSettings({})).toEqual({
      expireInSeconds: DEFAULT_EXPIRE_IN_SECONDS,
      superviseIntervalSeconds: DEFAULT_SUPERVISE_INTERVAL_SECONDS,
      monitorIntervalSeconds: DEFAULT_MONITOR_INTERVAL_SECONDS,
    });
    expect(
      loadQueueRuntimeSettings({
        QUEUE_EXPIRE_SECONDS: " 1 ",
        QUEUE_SUPERVISE_INTERVAL_SECONDS: "2",
        QUEUE_MONITOR_INTERVAL_SECONDS: "3",
      }),
    ).toEqual({
      expireInSeconds: 1,
      superviseIntervalSeconds: 2,
      monitorIntervalSeconds: 3,
    });
    expect(
      loadQueueRuntimeSettings({
        QUEUE_EXPIRE_SECONDS: "0",
        QUEUE_SUPERVISE_INTERVAL_SECONDS: "-5",
        QUEUE_MONITOR_INTERVAL_SECONDS: "not-a-number",
      }),
    ).toEqual({
      expireInSeconds: DEFAULT_EXPIRE_IN_SECONDS,
      superviseIntervalSeconds: DEFAULT_SUPERVISE_INTERVAL_SECONDS,
      monitorIntervalSeconds: DEFAULT_MONITOR_INTERVAL_SECONDS,
    });
    expect(
      loadQueueRuntimeSettings({
        QUEUE_EXPIRE_SECONDS: "1209601",
        QUEUE_SUPERVISE_INTERVAL_SECONDS: "86401",
        QUEUE_MONITOR_INTERVAL_SECONDS: "90000",
      }),
    ).toEqual({
      expireInSeconds: DEFAULT_EXPIRE_IN_SECONDS,
      superviseIntervalSeconds: DEFAULT_SUPERVISE_INTERVAL_SECONDS,
      monitorIntervalSeconds: DEFAULT_MONITOR_INTERVAL_SECONDS,
    });
    expect(
      loadQueueRuntimeSettings({
        QUEUE_EXPIRE_SECONDS: "1209600",
        QUEUE_SUPERVISE_INTERVAL_SECONDS: "86400",
        QUEUE_MONITOR_INTERVAL_SECONDS: "86400",
      }),
    ).toEqual({
      expireInSeconds: 1209600,
      superviseIntervalSeconds: 86400,
      monitorIntervalSeconds: 86400,
    });
  });

  it("defines the dead-letter queue first and wires skeleton, capture, replay, and verify-prod retry settings", () => {
    const definitions = createQueueDefinitions(
      {
        retryLimit: 3,
        retryDelaySeconds: 4,
        retryBackoff: false,
      },
      {
        expireInSeconds: 7,
        superviseIntervalSeconds: 60,
        monitorIntervalSeconds: 60,
      },
    );
    expect(definitions.map((definition) => definition.name)).toEqual([
      DEAD_LETTER_QUEUE,
      SKELETON_QUEUE,
      CAPTURE_QUEUE,
      REPLAY_QUEUE,
      VERIFY_PROD_QUEUE,
    ]);
    expect(definitions[1]).toMatchObject({
      policy: "exclusive",
      deadLetter: DEAD_LETTER_QUEUE,
      retryLimit: 3,
      retryDelay: 4,
      retryBackoff: false,
    });
    expect(definitions[2]).toMatchObject({
      policy: "standard",
      deadLetter: DEAD_LETTER_QUEUE,
      retryLimit: 3,
      retryDelay: 4,
      retryBackoff: false,
    });
    expect(definitions[3]).toMatchObject({
      policy: "standard",
      deadLetter: DEAD_LETTER_QUEUE,
      retryLimit: 3,
      retryDelay: 4,
      retryBackoff: false,
    });
    expect(definitions[4]).toMatchObject({
      name: VERIFY_PROD_QUEUE,
      policy: "standard",
      deadLetter: DEAD_LETTER_QUEUE,
      retryLimit: 3,
      retryDelay: 4,
      retryBackoff: false,
    });
    for (const definition of definitions) {
      expect(definition.expireInSeconds).toBe(7);
    }
  });
});

function fakeJob(overrides: Partial<MetadataJob> = {}): MetadataJob {
  return {
    id: randomUUID(),
    name: "skeleton",
    data: {},
    retryCount: 0,
    ...overrides,
  } as unknown as MetadataJob;
}

function fakeStore(): { store: QueueStore; sideEffects: unknown[]; deadLetters: unknown[] } {
  const sideEffects: unknown[] = [];
  const deadLetters: unknown[] = [];
  const store: QueueStore = {
    async claimIdempotencyKey() {
      return true;
    },
    async recordSideEffect(input) {
      sideEffects.push(input);
      return true;
    },
    async recordDeadLetter(input) {
      deadLetters.push(input);
      return true;
    },
  };
  return { store, sideEffects, deadLetters };
}

describe("handler behavior", () => {
  it("skeleton handler fails failTimes then records one keyed side effect", async () => {
    const { store, sideEffects } = fakeStore();
    const handler = createSkeletonHandler(store);
    const data = { failTimes: 1, failureId: "f-9", stage: "patch", attempt: 0 };
    const first = fakeJob({ retryCount: 0, data });
    await expect(handler([first])).rejects.toThrow(/skeleton handler failed/);
    expect(sideEffects).toHaveLength(0);

    const second = fakeJob({ retryCount: 1, data, singletonKey: "f-9:patch:0" });
    await handler([second]);
    expect(sideEffects).toEqual([
      {
        idempotencyKey: "f-9:patch:0",
        jobId: second.id,
        queueName: "skeleton",
        payload: data,
      },
    ]);
  });

  it("dead-letter handler maps source metadata into the dead-letter record", async () => {
    const { store, deadLetters } = fakeStore();
    const handler = createDeadLetterHandler(store);
    const sourceId = randomUUID();
    const data = { fail: true, idempotencyKey: "f-1:replay:0" };
    await handler([
      fakeJob({
        id: randomUUID(),
        name: DEAD_LETTER_QUEUE,
        data,
        retryCount: 0,
        sourceName: SKELETON_QUEUE,
        sourceId,
        sourceRetryCount: 1,
        sourceOutput: { name: "Error", message: "boom" },
        singletonKey: "f-1:replay:0",
      }),
    ]);
    expect(deadLetters).toEqual([
      {
        jobId: sourceId,
        jobName: SKELETON_QUEUE,
        idempotencyKey: "f-1:replay:0",
        failureCount: 2,
        retryCount: 1,
        error: "boom",
        payload: data,
      },
    ]);
  });
});

const baseDatabaseUrl = resolveDatabaseUrl(process.env);

async function databaseReachable(url: string): Promise<boolean> {
  const pool = createAdminPool(url, { connectionTimeoutMillis: 1000, max: 1 });
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(probe: () => Promise<T | null | undefined>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  for (;;) {
    try {
      const value = await probe();
      if (value !== null && value !== undefined) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      if (lastError instanceof Error) throw lastError;
      throw new Error("timed out waiting for queue condition");
    }
    await sleep(100);
  }
}

const liveDatabaseAvailable = await databaseReachable(baseDatabaseUrl);
const describeLive = liveDatabaseAvailable ? describe : describe.skip;

describeLive("durable queue against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_queue_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let worker: WorkerHandle | undefined;

  async function count(sql: string, params: unknown[] = []): Promise<number> {
    const result = await adminPool!.query(sql, params);
    return Number(result.rows[0]?.count ?? 0);
  }

  beforeAll(async () => {
    baseAdminPool = createAdminPool(baseDatabaseUrl, { max: 1 });
    await baseAdminPool.query(`CREATE DATABASE ${databaseName}`);

    const testUrl = new URL(baseDatabaseUrl);
    testUrl.pathname = `/${databaseName}`;
    const admin = createAdminPool(testUrl.toString(), { max: 2 });
    admin.on("error", () => undefined);
    adminPool = admin;
    const client = await admin.connect();
    try {
      const migrations = await loadMigrations();
      await runMigrations(client as unknown as MigrationClient, migrations);
    } finally {
      client.release();
    }

    worker = await startWorker(
      {
        DATABASE_URL: testUrl.toString(),
        QUEUE_RETRY_LIMIT: "1",
        QUEUE_RETRY_DELAY_SECONDS: "0",
        QUEUE_RETRY_BACKOFF: "false",
      },
      { startAttempts: 5 },
    );
  }, 60_000);

  afterAll(async () => {
    if (worker !== undefined) {
      await worker.stop().catch(() => undefined);
    }
    if (adminPool !== undefined) {
      await adminPool.end().catch(() => undefined);
    }
    if (baseAdminPool !== undefined) {
      await baseAdminPool
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
      await baseAdminPool.end().catch(() => undefined);
    }
  }, 30_000);

  it("creates skeleton, capture, replay, verify-prod, and dead-letter queues with configured retry settings", async () => {
    const result = await adminPool!.query(
      `SELECT name, policy, retry_limit, retry_delay, retry_backoff, dead_letter
       FROM pgboss.queue
       WHERE name = ANY($1::text[])
       ORDER BY name`,
      [[DEAD_LETTER_QUEUE, SKELETON_QUEUE, CAPTURE_QUEUE, REPLAY_QUEUE, VERIFY_PROD_QUEUE]],
    );
    expect(result.rows).toHaveLength(5);
    const skeleton = result.rows.find((row) => row.name === SKELETON_QUEUE);
    expect(skeleton).toMatchObject({
      policy: "exclusive",
      retry_limit: 1,
      retry_delay: 0,
      retry_backoff: false,
      dead_letter: DEAD_LETTER_QUEUE,
    });
    const capture = result.rows.find((row) => row.name === CAPTURE_QUEUE);
    expect(capture).toMatchObject({
      policy: "standard",
      retry_limit: 1,
      retry_delay: 0,
      retry_backoff: false,
      dead_letter: DEAD_LETTER_QUEUE,
    });
    const replay = result.rows.find((row) => row.name === REPLAY_QUEUE);
    expect(replay).toMatchObject({
      policy: "standard",
      retry_limit: 1,
      retry_delay: 0,
      retry_backoff: false,
      dead_letter: DEAD_LETTER_QUEUE,
    });
    const verifyProd = result.rows.find((row) => row.name === VERIFY_PROD_QUEUE);
    expect(verifyProd).toMatchObject({
      policy: "standard",
      retry_limit: 1,
      retry_delay: 0,
      retry_backoff: false,
      dead_letter: DEAD_LETTER_QUEUE,
    });
  });

  it("enqueues a key once before and after completion with no duplicate side effect", async () => {
    const queue = worker!.queue;
    const failureId = `dup-${suffix}`;
    const key = buildIdempotencyKey(failureId, "diagnose", 0);
    const input = {
      failureId,
      stage: "diagnose",
      attempt: 0,
      data: { marker: "duplicate-check" },
    };

    const firstId = await queue.enqueue(input);
    expect(firstId).toEqual(expect.any(String));
    expect(await queue.enqueue(input)).toBeNull();

    const sideEffect = await waitFor(async () => {
      const result = await adminPool!.query(
        `SELECT idempotency_key, job_id, queue_name, payload
         FROM queue_side_effects
         WHERE idempotency_key = $1`,
        [key],
      );
      return result.rows[0] ?? null;
    });
    expect(sideEffect).toMatchObject({
      idempotency_key: key,
      job_id: firstId,
      queue_name: SKELETON_QUEUE,
    });
    expect(sideEffect.payload).toMatchObject({
      marker: "duplicate-check",
      idempotencyKey: key,
    });

    await waitFor(async () => {
      const result = await adminPool!.query(
        "SELECT state FROM pgboss.job WHERE id = $1",
        [firstId],
      );
      return result.rows[0]?.state === "completed" ? true : null;
    });

    expect(await queue.enqueue(input)).toBeNull();
    await sleep(700);

    expect(
      await count(
        "SELECT count(*)::int AS count FROM queue_side_effects WHERE idempotency_key = $1",
        [key],
      ),
    ).toBe(1);
    expect(
      await count(
        "SELECT count(*)::int AS count FROM pgboss.job WHERE name = $1 AND singleton_key = $2",
        [SKELETON_QUEUE, key],
      ),
    ).toBe(1);
    expect(
      await count(
        "SELECT count(*)::int AS count FROM queue_idempotency WHERE idempotency_key = $1",
        [key],
      ),
    ).toBe(1);
  }, 30_000);

  it("schedules only one job when duplicate enqueues race", async () => {
    const queue = worker!.queue;
    const key = `race-${suffix}:report:0`;
    const results = await Promise.all([
      queue.enqueue({ idempotencyKey: key, data: { marker: "race" } }),
      queue.enqueue({ idempotencyKey: key, data: { marker: "race" } }),
    ]);
    expect(results.filter((id) => id !== null)).toHaveLength(1);
    expect(results.filter((id) => id === null)).toHaveLength(1);

    await waitFor(async () => {
      const n = await count(
        "SELECT count(*)::int AS count FROM queue_side_effects WHERE idempotency_key = $1",
        [key],
      );
      return n === 1 ? true : null;
    });
    await sleep(400);
    expect(
      await count(
        "SELECT count(*)::int AS count FROM pgboss.job WHERE name = $1 AND singleton_key = $2",
        [SKELETON_QUEUE, key],
      ),
    ).toBe(1);
  }, 30_000);

  it("enqueues distinct durable replay jobs for two replays of the same failure", async () => {
    const enqueuer = createReplayEnqueuer(worker!.queue);
    const failureId = randomUUID();
    const tenantId = randomUUID();
    const patchId = randomUUID();
    const firstReplay = randomUUID();
    const secondReplay = randomUUID();
    const base = { tenantId, patchId, failureId };
    await enqueuer.enqueue({ ...base, replayId: firstReplay, runnerType: "runner" });
    await enqueuer.enqueue({ ...base, replayId: secondReplay, runnerType: "test-run" });

    const keys = [
      `${failureId}:replay:${firstReplay}`,
      `${failureId}:replay:${secondReplay}`,
    ];
    const result = await adminPool!.query(
      `SELECT singleton_key FROM pgboss.job
       WHERE name = $1 AND singleton_key = ANY($2::text[])
       ORDER BY singleton_key`,
      [REPLAY_QUEUE, keys],
    );
    expect(result.rows.map((row) => row.singleton_key)).toEqual([...keys].sort());

    await expect(
      enqueuer.enqueue({ ...base, replayId: firstReplay, runnerType: "runner" }),
    ).rejects.toThrow(/not enqueued/);
  }, 30_000);

  it("retries a failing job with failTimes and completes after the configured retry", async () => {
    const queue = worker!.queue;
    const key = `retry-${suffix}:publish:0`;
    const jobId = await queue.enqueue({
      idempotencyKey: key,
      data: { failTimes: 1, marker: "retry-then-pass" },
    });
    expect(jobId).not.toBeNull();

    await waitFor(async () => {
      const result = await adminPool!.query(
        "SELECT idempotency_key, payload FROM queue_side_effects WHERE idempotency_key = $1",
        [key],
      );
      return result.rows[0] ?? null;
    });
    const job = await waitFor(async () => {
      const result = await adminPool!.query(
        "SELECT state, retry_count FROM pgboss.job WHERE id = $1",
        [jobId],
      );
      const row = result.rows[0];
      return row?.state === "completed" ? row : null;
    });
    expect(Number(job.retry_count)).toBe(1);
    expect(
      await count("SELECT count(*)::int AS count FROM dead_letter_jobs WHERE job_id = $1", [
        jobId,
      ]),
    ).toBe(0);
  }, 30_000);

  it("moves an exhausted failing job to the dead-letter record with job name and failure count", async () => {
    const queue = worker!.queue;
    const key = `dlq-${suffix}:replay:0`;
    const jobId = await queue.enqueue({
      idempotencyKey: key,
      data: { fail: true, marker: "dead-letter" },
    });
    expect(jobId).not.toBeNull();

    const record = await waitFor(async () => {
      const result = await adminPool!.query(
        `SELECT job_id, job_name, idempotency_key, failure_count, retry_count, error, payload
         FROM dead_letter_jobs
         WHERE job_id = $1`,
        [jobId],
      );
      return result.rows[0] ?? null;
    });
    expect(record).toMatchObject({
      job_id: jobId,
      job_name: SKELETON_QUEUE,
      idempotency_key: key,
      failure_count: 2,
      retry_count: 1,
    });
    expect(String(record.error)).toContain("skeleton handler failed");
    expect(record.payload).toMatchObject({
      fail: true,
      marker: "dead-letter",
      idempotencyKey: key,
    });
    expect(
      await count("SELECT count(*)::int AS count FROM dead_letter_jobs WHERE job_id = $1", [
        jobId,
      ]),
    ).toBe(1);
    expect(
      await count(
        "SELECT count(*)::int AS count FROM queue_side_effects WHERE idempotency_key = $1",
        [key],
      ),
    ).toBe(0);
  }, 30_000);

  it("records a side-effect key idempotently through the store", async () => {
    const store = createQueueStore(adminPool!);
    const key = `direct-${suffix}`;
    expect(
      await store.recordSideEffect({
        idempotencyKey: key,
        jobId: randomUUID(),
        queueName: SKELETON_QUEUE,
        payload: { direct: true },
      }),
    ).toBe(true);
    expect(
      await store.recordSideEffect({
        idempotencyKey: key,
        jobId: randomUUID(),
        queueName: SKELETON_QUEUE,
        payload: { direct: true },
      }),
    ).toBe(false);
    expect(
      await count(
        "SELECT count(*)::int AS count FROM queue_side_effects WHERE idempotency_key = $1",
        [key],
      ),
    ).toBe(1);
  });

  it("keeps GET /healthz at 200 {\"ok\":true} while the worker runs", async () => {
    const app = createApp();
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.text()).toBe('{"ok":true}');
  });
});
