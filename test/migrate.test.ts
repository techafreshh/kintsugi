import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatMigrationReport,
  loadMigrations,
  runMigrations,
  type MigrationClient,
  type MigrationFile,
  type QueryResultLike,
} from "../apps/server/src/db/migrate.js";

/**
 * Migration runner tests (issue #84). A tiny in-memory fake client models the
 * `schema_migrations` ledger plus transactions, so ordering, idempotency,
 * advisory locking and rollback are proven without a live Postgres.
 */
class FakePgClient implements MigrationClient {
  readonly applied = new Set<string>();
  readonly executed: string[] = [];
  readonly locked: number[] = [];
  readonly unlocked: number[] = [];
  private pendingInsert: string | null = null;
  private inTransaction = false;
  private failOn: RegExp | null;

  constructor(options: { failOn?: RegExp } = {}) {
    this.failOn = options.failOn ?? null;
  }

  async query(text: string, params?: unknown[]): Promise<QueryResultLike> {
    this.executed.push(text.trim().split("\n")[0] ?? "");
    if (text.startsWith("BEGIN")) {
      this.inTransaction = true;
      return { rows: [] };
    }
    if (text.startsWith("COMMIT")) {
      if (this.pendingInsert !== null) this.applied.add(this.pendingInsert);
      this.pendingInsert = null;
      this.inTransaction = false;
      return { rows: [] };
    }
    if (text.startsWith("ROLLBACK")) {
      this.pendingInsert = null;
      this.inTransaction = false;
      return { rows: [] };
    }
    if (text.includes("pg_advisory_lock")) {
      this.locked.push(Number(params?.[0]));
      return { rows: [] };
    }
    if (text.includes("pg_advisory_unlock")) {
      this.unlocked.push(Number(params?.[0]));
      return { rows: [] };
    }
    if (text.startsWith("CREATE TABLE IF NOT EXISTS schema_migrations")) {
      return { rows: [] };
    }
    if (text.startsWith("SELECT name FROM schema_migrations")) {
      return { rows: [...this.applied].sort().map((name) => ({ name })) };
    }
    if (text.startsWith("INSERT INTO schema_migrations (name)")) {
      if (!this.inTransaction) throw new Error("insert outside transaction");
      this.pendingInsert = String(params?.[0]);
      return { rows: [] };
    }
    if (this.failOn !== null && this.failOn.test(text)) {
      throw new Error(`migration failed: ${text.split("\n")[0]}`);
    }
    return { rows: [] };
  }
}

const MIGRATIONS: MigrationFile[] = [
  { name: "0001_init.sql", sql: "CREATE TABLE a (id text);" },
  { name: "0002_more.sql", sql: "CREATE TABLE b (id text);" },
];

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
});

describe("loadMigrations", () => {
  it("reads .sql files sorted ascending and ignores other files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-migrations-"));
    tempDirs.push(dir);
    writeFileSync(join(dir, "0002_b.sql"), "SELECT 2;");
    writeFileSync(join(dir, "0001_a.sql"), "SELECT 1;");
    writeFileSync(join(dir, "README.md"), "not a migration");
    const files = await loadMigrations(dir);
    expect(files.map((f) => f.name)).toEqual(["0001_a.sql", "0002_b.sql"]);
    expect(files[0]?.sql).toBe("SELECT 1;");
  });

  it("default directory contains the baseline migration", async () => {
    const files = await loadMigrations();
    expect(files.some((f) => f.name === "0001_init.sql")).toBe(true);
  });
});

describe("runMigrations", () => {
  it("applies every pending migration in order on the first run", async () => {
    const client = new FakePgClient();
    const report = await runMigrations(client, MIGRATIONS);
    expect(report).toEqual({ applied: ["0001_init.sql", "0002_more.sql"], pending: [] });
    expect([...client.applied]).toEqual(["0001_init.sql", "0002_more.sql"]);
    expect(formatMigrationReport(report)).toBe("applied 2 migration(s), 0 pending migrations");
  });

  it("is idempotent: a second run applies nothing and reports 0 pending", async () => {
    const client = new FakePgClient();
    await runMigrations(client, MIGRATIONS);
    const second = await runMigrations(client, MIGRATIONS);
    expect(second).toEqual({ applied: [], pending: [] });
    expect(formatMigrationReport(second)).toBe("applied 0 migration(s), 0 pending migrations");
  });

  it("holds the advisory lock for the whole run and always unlocks", async () => {
    const client = new FakePgClient();
    await runMigrations(client, MIGRATIONS);
    expect(client.locked).toHaveLength(1);
    expect(client.unlocked).toEqual(client.locked);
  });

  it("rolls back a failing migration, does not record it, and rethrows", async () => {
    const client = new FakePgClient({ failOn: /CREATE TABLE b/ });
    await expect(runMigrations(client, MIGRATIONS)).rejects.toThrow(/migration failed/);
    expect([...client.applied]).toEqual(["0001_init.sql"]);
    expect(client.unlocked).toHaveLength(1);
    // A later run with the failure fixed retries only the failed file.
    const retry = new FakePgClient();
    retry.applied.add("0001_init.sql");
    const report = await runMigrations(retry, MIGRATIONS);
    expect(report.applied).toEqual(["0002_more.sql"]);
  });
});
