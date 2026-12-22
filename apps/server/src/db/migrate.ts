/**
 * SQL migration runner (issue #84): loads `apps/server/migrations/*.sql`
 * sorted by name, records applied files in `schema_migrations`, and applies
 * each pending file in its own transaction while holding a session advisory
 * lock so concurrent runners never double-apply. The runner only needs a tiny
 * query interface, which keeps it testable with a fake client and no Postgres.
 */
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { backfillAuditChain } from "./audit-backfill.js";
import { backfillFailureFingerprints } from "./recurrence-backfill.js";

export interface MigrationFile {
  name: string;
  sql: string;
}

export interface QueryResultLike {
  rows: Array<Record<string, unknown>>;
}

export interface MigrationClient {
  query(text: string, params?: unknown[]): Promise<QueryResultLike>;
}

export interface MigrationReport {
  /** Migration file names applied during this run, in order. */
  applied: string[];
  /** File names still unapplied after this run ([] on success). */
  pending: string[];
}

const LEDGER_SQL = `CREATE TABLE IF NOT EXISTS schema_migrations (
  name text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
)`;

/** Single bigint key for the session advisory lock guarding migrations. */
const ADVISORY_LOCK_KEY = 84_2026;

/** Resolves to `apps/server/migrations/` from both `src/db` and `dist/db`. */
export function defaultMigrationsDir(): string {
  return fileURLToPath(new URL("../../migrations/", import.meta.url));
}

/**
 * Reads every `.sql` file in `dir` sorted by filename (ascending), so file
 * prefixes (`0001_`, `0002_`) define deterministic apply order.
 */
export async function loadMigrations(dir: string = defaultMigrationsDir()): Promise<MigrationFile[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();
  const files: MigrationFile[] = [];
  for (const name of names) {
    files.push({ name, sql: await readFile(path.join(dir, name), "utf8") });
  }
  return files;
}

async function appliedNames(client: MigrationClient): Promise<Set<string>> {
  const result = await client.query("SELECT name FROM schema_migrations ORDER BY name");
  return new Set(result.rows.map((row) => String(row.name)));
}

const POST_MIGRATION_STEPS: Record<
  string,
  (client: MigrationClient) => Promise<void>
> = {
  // Chains pre-0014 approval/audit rows inside the same migration transaction.
  "0014_audit_chain.sql": async (client) => {
    await backfillAuditChain(client);
  },
  // Fingerprints legacy failure rows inside the 0020 migration transaction.
  "0020_recurrence_scan_indexes.sql": async (client) => {
    await backfillFailureFingerprints(client);
  },
};

async function applyOne(client: MigrationClient, migration: MigrationFile): Promise<void> {
  await client.query("BEGIN");
  try {
    await client.query(migration.sql);
    const step = POST_MIGRATION_STEPS[migration.name];
    if (step !== undefined) await step(client);
    await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [migration.name]);
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The original failure is the one worth surfacing.
    }
    throw error;
  }
}

/**
 * Applies all pending migrations on `client` under an advisory lock, then
 * releases the lock. Any migration failure rolls back its transaction and
 * rethrows; the ledger never records a failed file.
 */
export async function runMigrations(
  client: MigrationClient,
  migrations: MigrationFile[],
): Promise<MigrationReport> {
  // Session-level lock; unlock runs in finally even when a migration throws.
  await client.query("SELECT pg_advisory_lock($1)", [ADVISORY_LOCK_KEY]);
  try {
    await client.query(LEDGER_SQL);
    const applied = await appliedNames(client);
    const pending = migrations.filter((migration) => !applied.has(migration.name));
    const appliedNow: string[] = [];
    for (const migration of pending) {
      await applyOne(client, migration);
      appliedNow.push(migration.name);
    }
    return { applied: appliedNow, pending: [] };
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [ADVISORY_LOCK_KEY]);
  }
}

/** Deterministic one-line report printed by the migrate CLI. */
export function formatMigrationReport(report: MigrationReport): string {
  return `applied ${report.applied.length} migration(s), ${report.pending.length} pending migrations`;
}
