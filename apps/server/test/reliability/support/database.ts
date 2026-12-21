/**
 * Isolated temp Postgres lifecycle for the issue #115 reliability suite:
 * reachability probe plus per-file database creation, full migration
 * application, least-privilege application/admin pools, and forced cleanup.
 */
import { randomUUID } from "node:crypto";
import type { Pool as PgPool } from "pg";
import { resolveDatabaseUrl } from "../../../src/config.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../../../src/db/migrate.js";
import { createAdminPool, createPool } from "../../../src/db/pool.js";

export interface TempDatabase {
  readonly name: string;
  readonly url: string;
  readonly adminPool: PgPool;
  readonly appPool: PgPool;
  drop(): Promise<void>;
}

function databaseName(prefix: string): string {
  const safePrefix = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .slice(0, 16);
  const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
  return `kintsugi_rel_${safePrefix || "test"}_${process.pid}_${suffix}`;
}

export async function isDatabaseReachable(
  baseUrl: string = resolveDatabaseUrl(process.env),
): Promise<boolean> {
  const pool = createAdminPool(baseUrl, {
    connectionTimeoutMillis: 1000,
    max: 1,
  });
  pool.on("error", () => undefined);
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

export async function createTempDatabase(
  prefix: string,
  baseUrl: string = resolveDatabaseUrl(process.env),
): Promise<TempDatabase> {
  const name = databaseName(prefix);
  const basePool = createAdminPool(baseUrl, {
    connectionTimeoutMillis: 5000,
    max: 1,
  });
  basePool.on("error", () => undefined);
  let adminPool: PgPool | null = null;
  let appPool: PgPool | null = null;
  let created = false;
  try {
    await basePool.query(`CREATE DATABASE ${name}`);
    created = true;

    const testUrl = new URL(baseUrl);
    testUrl.pathname = `/${name}`;
    const url = testUrl.toString();

    adminPool = createAdminPool(url, { max: 2 });
    adminPool.on("error", () => undefined);
    const client = await adminPool.connect();
    try {
      const migrations = await loadMigrations();
      await runMigrations(client as unknown as MigrationClient, migrations);
    } finally {
      client.release();
    }

    appPool = createPool(url);
    appPool.on("error", () => undefined);
    const admin = adminPool;
    const app = appPool;
    let dropPromise: Promise<void> | null = null;

    const drop = (): Promise<void> => {
      if (dropPromise === null) {
        dropPromise = (async () => {
          await app.end().catch(() => undefined);
          await admin.end().catch(() => undefined);
          await basePool
            .query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
            .catch(() => undefined);
          await basePool.end().catch(() => undefined);
        })();
      }
      return dropPromise;
    };

    return { name, url, adminPool: admin, appPool: app, drop };
  } catch (error) {
    if (appPool !== null) await appPool.end().catch(() => undefined);
    if (adminPool !== null) await adminPool.end().catch(() => undefined);
    if (created) {
      await basePool
        .query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
        .catch(() => undefined);
    }
    await basePool.end().catch(() => undefined);
    throw error;
  }
}
