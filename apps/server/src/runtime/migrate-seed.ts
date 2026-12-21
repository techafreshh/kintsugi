/**
 * Unified runtime database preparation (issue #339): apply ordered Postgres
 * migrations with the existing privileged runner and optionally seed the
 * idempotent public demo workspace on one admin pool.
 */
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
    let seed: DemoSeedSummary | null = null;
    if (seedDemo) {
      const seeder = createDemoSeeder({
        repository: createDemoRepository(pool),
      });
      seed = await seeder.run();
      logger?.info("kintsugi demo workspace ready", {
        tenant_slug: seed.tenantSlug,
        failures: seed.counts.failures,
        instances: seed.counts.instances,
      });
    }
    return { migrations, seed };
  } finally {
    await pool.end().catch(() => undefined);
  }
}
