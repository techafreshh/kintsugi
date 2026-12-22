/**
 * Unified runtime database preparation (issue #339): apply ordered Postgres
 * migrations with the existing privileged runner and optionally seed the
 * idempotent public demo workspace on one admin pool.
 */
import type { Pool as PgPool } from "pg";
import { createAdminPool } from "../db/pool.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationReport,
} from "../db/migrate.js";
import { createDemoRepository } from "../db/demo-repository.js";
import { createDemoSeeder } from "../demo/seeder.js";
import type { DemoSeedSummary } from "../demo/types.js";
import type { Logger } from "../logging/index.js";

export interface PrepareRuntimeDatabaseOptions {
  databaseUrl: string;
  seedDemo: boolean;
  logger?: Logger;
}

export interface SeedDemoWorkspaceOptions {
  databaseUrl: string;
  logger?: Logger;
  connectionTimeoutMillis?: number;
  signal?: AbortSignal;
}

export interface RuntimeDatabasePreparation {
  migrations: MigrationReport;
  seed: DemoSeedSummary | null;
}

/** Blank/unset seeds by default; explicit 0/false/off/no disables seeding. */
export function parseSeedDemoSetting(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const value = (env.KINTSUGI_SEED_DEMO ?? "").trim().toLowerCase();
  if (value === "") return true;
  return !(
    value === "0" ||
    value === "false" ||
    value === "off" ||
    value === "no"
  );
}

async function seedDemoOnPool(
  pool: PgPool,
  logger?: Logger,
): Promise<DemoSeedSummary> {
  const seeder = createDemoSeeder({
    repository: createDemoRepository(pool),
  });
  const seed = await seeder.run();
  logger?.info("kintsugi demo workspace ready", {
    tenant_slug: seed.tenantSlug,
    failures: seed.counts.failures,
    instances: seed.counts.instances,
  });
  return seed;
}

/** Idempotently seeds the fixed public demo workspace on a short-lived admin pool. */
export async function seedDemoWorkspace(
  options: SeedDemoWorkspaceOptions,
): Promise<DemoSeedSummary> {
  const { databaseUrl, logger, connectionTimeoutMillis = 2000, signal } = options;
  const abortedError = (): Error => new Error("kintsugi demo workspace seed aborted");
  if (signal?.aborted) throw abortedError();
  const pool = createAdminPool(databaseUrl, {
    connectionTimeoutMillis,
    max: 1,
  });
  pool.on("error", (error: unknown) => {
    logger?.warn("kintsugi runtime admin pool error", {
      error: error instanceof Error ? error.message : String(error),
    });
  });
  let aborted = false;
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    if (signal === undefined) return;
    onAbort = () => {
      aborted = true;
      reject(abortedError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
  // A late abort after the seed won the race must not surface as unhandled.
  void abortPromise.catch(() => undefined);
  try {
    const seeding = seedDemoOnPool(pool, logger);
    return await (signal === undefined
      ? seeding
      : Promise.race([seeding, abortPromise]));
  } finally {
    if (signal !== undefined && onAbort !== undefined) {
      signal.removeEventListener("abort", onAbort);
    }
    if (aborted) {
      // The active query may be blocked; do not await an unbounded pool end.
      void pool.end().catch(() => undefined);
    } else {
      await pool.end().catch(() => undefined);
    }
  }
}

export async function prepareRuntimeDatabase(
  options: PrepareRuntimeDatabaseOptions,
): Promise<RuntimeDatabasePreparation> {
  const { databaseUrl, seedDemo, logger } = options;
  const pool = createAdminPool(databaseUrl);
  pool.on("error", (error: unknown) => {
    logger?.warn("kintsugi runtime admin pool error", {
      error: error instanceof Error ? error.message : String(error),
    });
  });
  try {
    const client = await pool.connect();
    let migrations: MigrationReport;
    try {
      migrations = await runMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    logger?.info("kintsugi database migrations applied", {
      applied: migrations.applied.length,
      pending: migrations.pending.length,
    });
    const seed = seedDemo
      ? await seedDemoOnPool(pool, logger)
      : null;
    return { migrations, seed };
  } finally {
    await pool.end().catch(() => undefined);
  }
}
