import pg from "pg";
import type { Pool as PgPool } from "pg";

/** Postgres connection pool for the v2 server and migration runner. */
export function createPool(databaseUrl: string): PgPool {
  return new pg.Pool({ connectionString: databaseUrl });
}
