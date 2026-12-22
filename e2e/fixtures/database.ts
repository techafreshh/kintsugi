/**
 * Isolated per-run Postgres lifecycle for the E2E stack: resolves the base
 * connection contract, creates a uniquely named temp database, applies the
 * compiled migration CLI, seeds one tenant + owner user through RLS, and drops
 * the database (WITH FORCE) on teardown. Fails fast with actionable guidance
 * when Postgres is not reachable.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import type { Pool as PgPool } from "pg";
import {
  OWNER_EMAIL,
  OWNER_PASSWORD,
  TENANT_NAME,
  TENANT_SLUG,
} from "./fixture-data.js";
import { REPO_ROOT, runToCompletion } from "./processes.js";

export interface E2eDatabase {
  name: string;
  url: string;
  tenantId: string;
  userId: string;
  slug: string;
  email: string;
  password: string;
  drop(): Promise<void>;
}

export interface CreateE2eDatabaseOptions {
  suffix?: string;
}

function trimmed(value: string | undefined): string {
  return value?.trim() ?? "";
}

/** Mirrors `resolveDatabaseUrl` in apps/server/src/config.ts. */
export function resolveBaseDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const explicit = trimmed(env.DATABASE_URL);
  if (explicit !== "") return explicit;
  const user = encodeURIComponent(trimmed(env.POSTGRES_USER) || "kintsugi");
  const password = trimmed(env.POSTGRES_PASSWORD);
  const port = trimmed(env.POSTGRES_PORT) || "5432";
  const database = encodeURIComponent(trimmed(env.POSTGRES_DB) || "kintsugi");
  const auth = password === "" ? user : `${user}:${encodeURIComponent(password)}`;
  return `postgres://${auth}@127.0.0.1:${port}/${database}`;
}

function maskedUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.password !== "") url.password = "[redacted]";
    return url.toString();
  } catch {
    return "configured database URL";
  }
}

async function seedOwner(
  pool: PgPool,
  tenantId: string,
): Promise<string> {
  const passwordModule = (await import(
    pathToFileURL(join(REPO_ROOT, "apps/server/dist/auth/password.js")).href
  )) as { hashPassword(password: string): Promise<string> };
  const passwordHash = await passwordModule.hashPassword(OWNER_PASSWORD);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE kintsugi_app");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const inserted = await client.query(
      `INSERT INTO users (tenant_id, email, name, role, password_hash)
       VALUES ($1, $2, $3, 'owner', $4)
       RETURNING id`,
      [tenantId, OWNER_EMAIL.toLowerCase(), "E2E Owner", passwordHash],
    );
    const row = inserted.rows[0];
    if (row === undefined) throw new Error("owner insert returned no row");
    await client.query("COMMIT");
    return String(row.id);
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Keep the original seeding error.
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function createE2eDatabase(
  options: CreateE2eDatabaseOptions = {},
): Promise<E2eDatabase> {
  const baseUrl = resolveBaseDatabaseUrl();
  const safeSuffix = (options.suffix ?? randomUUID().replace(/-/g, "").slice(0, 10))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const databaseName = `kintsugi_e2e_${process.pid}_${safeSuffix || "run"}`;
  let basePool: PgPool | null = null;
  let tempPool: PgPool | null = null;
  let created = false;
  try {
    basePool = new pg.Pool({
      connectionString: baseUrl,
      max: 1,
      connectionTimeoutMillis: 5_000,
    });
    basePool.on("error", () => undefined);
    try {
      await basePool.query("SELECT 1");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Postgres is not reachable at ${maskedUrl(baseUrl)}: ${message}. ` +
          "Start it with `docker compose up -d db` or set DATABASE_URL / POSTGRES_* before running `npm run e2e`.",
      );
    }
    await basePool.query(`CREATE DATABASE ${databaseName}`);
    created = true;

    const tempUrl = new URL(baseUrl);
    tempUrl.pathname = `/${databaseName}`;
    const urlText = tempUrl.toString();

    await runToCompletion({
      name: "migrate CLI",
      args: ["apps/server/dist/db/migrate-cli.js"],
      env: { DATABASE_URL: urlText },
      timeoutMs: 60_000,
    });

    tempPool = new pg.Pool({
      connectionString: urlText,
      max: 2,
      connectionTimeoutMillis: 5_000,
    });
    tempPool.on("error", () => undefined);
    const tenantResult = await tempPool.query(
      `INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id`,
      [TENANT_NAME, TENANT_SLUG],
    );
    const tenantRow = tenantResult.rows[0];
    if (tenantRow === undefined) throw new Error("tenant insert returned no row");
    const tenantId = String(tenantRow.id);
    const userId = await seedOwner(tempPool, tenantId);
    // Seed the fixed public demo workspace so preview-mode guarded screens
    // render populated failures, approvals, and instances (issue #377).
    await runToCompletion({
      name: "demo seed CLI",
      args: ["apps/server/dist/demo/seed-cli.js"],
      env: { DATABASE_URL: urlText },
      timeoutMs: 60_000,
    });

    let dropPromise: Promise<void> | null = null;
    const drop = (): Promise<void> => {
      if (dropPromise === null) {
        dropPromise = (async () => {
          try {
            if (tempPool !== null) {
              await tempPool.end().catch(() => undefined);
              tempPool = null;
            }
            if (basePool !== null) {
              await basePool
                .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
                .catch((error: unknown) => {
                  console.error(
                    `[e2e] failed to drop ${databaseName}: ${
                      error instanceof Error ? error.message : String(error)
                    }`,
                  );
                });
            }
          } finally {
            if (basePool !== null) {
              await basePool.end().catch(() => undefined);
              basePool = null;
            }
          }
        })();
      }
      return dropPromise;
    };

    return {
      name: databaseName,
      url: urlText,
      tenantId,
      userId,
      slug: TENANT_SLUG,
      email: OWNER_EMAIL.toLowerCase(),
      password: OWNER_PASSWORD,
      drop,
    };
  } catch (error) {
    if (tempPool !== null) await tempPool.end().catch(() => undefined);
    if (created && basePool !== null) {
      await basePool
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
    }
    if (basePool !== null) await basePool.end().catch(() => undefined);
    throw error;
  }
}
