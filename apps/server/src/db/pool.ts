import pg from "pg";
import type { Pool as PgPool, PoolConfig } from "pg";
import { APP_ROLE } from "./tenant-context.js";

/**
 * Application connection pool: connects as the least-privilege `kintsugi_app`
 * role (issue #85) so RLS policies apply even to raw queries. Admin/migration
 * work uses `createAdminPool`.
 */
export function createPool(databaseUrl: string): PgPool {
  return new pg.Pool({
    connectionString: databaseUrl,
    options: `-c role=${APP_ROLE}`,
  });
}

/** Admin/migration connection pool: keeps the configured role (no role switch). */
export function createAdminPool(
  databaseUrl: string,
  options: Omit<PoolConfig, "connectionString"> = {},
): PgPool {
  return new pg.Pool({ ...options, connectionString: databaseUrl });
}
