import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { withTenant } from "../apps/server/src/db/tenant-context.js";
import { createTenant } from "../apps/server/src/db/tenant.js";

/**
 * Tenant-scoped composite foreign keys (issue #156): static migration
 * contract, live schema inventory, cross-tenant insert/update rejection, delete
 * actions, and the upgrade cleanup path for pre-existing invalid links.
 */

const TENANT_TABLES = [
  "users",
  "sessions",
  "instances",
  "workflows",
  "failures",
  "diagnoses",
  "patches",
  "replays",
  "approvals",
  "audit_events",
  "usage_counters",
  "llm_traces",
] as const;

interface ExpectedForeignKey {
  name: string;
  child: string;
  column: string;
  parent: string;
  action: "CASCADE" | "SET NULL";
}

const EXPECTED_FOREIGN_KEYS: ExpectedForeignKey[] = [
  { name: "sessions_user_id_fkey", child: "sessions", column: "user_id", parent: "users", action: "CASCADE" },
  { name: "workflows_instance_id_fkey", child: "workflows", column: "instance_id", parent: "instances", action: "SET NULL" },
  { name: "failures_instance_id_fkey", child: "failures", column: "instance_id", parent: "instances", action: "SET NULL" },
  { name: "diagnoses_failure_id_fkey", child: "diagnoses", column: "failure_id", parent: "failures", action: "CASCADE" },
  { name: "patches_failure_id_fkey", child: "patches", column: "failure_id", parent: "failures", action: "CASCADE" },
  { name: "patches_diagnosis_id_fkey", child: "patches", column: "diagnosis_id", parent: "diagnoses", action: "SET NULL" },
  { name: "replays_failure_id_fkey", child: "replays", column: "failure_id", parent: "failures", action: "CASCADE" },
  { name: "replays_patch_id_fkey", child: "replays", column: "patch_id", parent: "patches", action: "SET NULL" },
  { name: "approvals_failure_id_fkey", child: "approvals", column: "failure_id", parent: "failures", action: "CASCADE" },
  { name: "approvals_patch_id_fkey", child: "approvals", column: "patch_id", parent: "patches", action: "SET NULL" },
  { name: "llm_traces_failure_id_fkey", child: "llm_traces", column: "failure_id", parent: "failures", action: "CASCADE" },
  { name: "llm_traces_diagnosis_id_fkey", child: "llm_traces", column: "diagnosis_id", parent: "diagnoses", action: "SET NULL" },
  { name: "failures_prior_failure_id_fkey", child: "failures", column: "prior_failure_id", parent: "failures", action: "SET NULL" },
];

const migrationSql = readFileSync(
  "apps/server/migrations/0016_tenant_scoped_foreign_keys.sql",
  "utf8",
);
const recurrenceMigrationSql = readFileSync(
  "apps/server/migrations/0018_failure_recurrence.sql",
  "utf8",
);
const orphanCleanupMigrationSql = readFileSync(
  "apps/server/migrations/0019_failure_orphan_proposal_cleanup.sql",
  "utf8",
);

function fkMigrationSql(fk: ExpectedForeignKey): string {
  return fk.name === "failures_prior_failure_id_fkey"
    ? recurrenceMigrationSql
    : migrationSql;
}

describe("tenant-scoped foreign key migration contract", () => {
  it("adds a composite (tenant_id, id) unique constraint on every tenant table", () => {
    for (const table of TENANT_TABLES) {
      expect(migrationSql, table).toMatch(
        new RegExp(
          `ALTER TABLE\\s+${table}\\s+ADD CONSTRAINT\\s+${table}_tenant_id_id_key\\s+UNIQUE\\s*\\(tenant_id, id\\);`,
          "i",
        ),
      );
    }
  });

  it("replaces every legacy single-column FK with a composite tenant-scoped FK", () => {
    for (const fk of EXPECTED_FOREIGN_KEYS) {
      const sql = fkMigrationSql(fk);
      expect(sql, `${fk.name} drop`).toMatch(
        new RegExp(
          `ALTER TABLE\\s+${fk.child}\\s+DROP CONSTRAINT IF EXISTS\\s+${fk.name};`,
          "i",
        ),
      );
      const deleteAction =
        fk.action === "CASCADE"
          ? `ON DELETE\\s+CASCADE`
          : `ON DELETE\\s+SET\\s+NULL\\s*\\(${fk.column}\\)`;
      expect(sql, `${fk.name} add`).toMatch(
        new RegExp(
          `ALTER TABLE\\s+${fk.child}\\s+ADD CONSTRAINT\\s+${fk.name}\\s+` +
            `FOREIGN KEY\\s*\\(tenant_id, ${fk.column}\\)\\s+` +
            `REFERENCES\\s+${fk.parent}\\s*\\(tenant_id, id\\)\\s+${deleteAction};`,
          "i",
        ),
      );
    }
    expect(migrationSql).not.toMatch(/REFERENCES\s+\w+\s*\(\s*id\s*\)/i);
    expect(migrationSql).not.toMatch(/FOREIGN KEY\s*\(\s*[^,)]+\)/i);
  });

  it("persists recurrence columns, indexes, and the scoped self-FK in 0018", () => {
    for (const column of [
      "fingerprint text",
      "prior_failure_id uuid",
      "rollback_proposal jsonb",
      "rollback_proposed_at timestamptz",
    ]) {
      expect(recurrenceMigrationSql).toContain(
        `ADD COLUMN IF NOT EXISTS ${column}`,
      );
    }
    expect(recurrenceMigrationSql).toContain(
      "CREATE INDEX IF NOT EXISTS failures_tenant_fingerprint_idx",
    );
    expect(recurrenceMigrationSql).toContain(
      "CREATE INDEX IF NOT EXISTS failures_tenant_prior_idx",
    );
  });

  it("clears orphaned rollback proposals and installs delete cleanup trigger in 0019", () => {
    expect(orphanCleanupMigrationSql).toMatch(
      /UPDATE\s+failures\s+SET\s+rollback_proposal\s*=\s*NULL,\s*rollback_proposed_at\s*=\s*NULL\s+WHERE\s+prior_failure_id\s+IS\s+NULL/i,
    );
    expect(orphanCleanupMigrationSql).toMatch(
      /CREATE OR REPLACE FUNCTION\s+clear_orphaned_failure_rollback_proposal\(\)[\s\S]*UPDATE\s+failures\s+SET\s+prior_failure_id\s*=\s*NULL,\s*rollback_proposal\s*=\s*NULL,\s*rollback_proposed_at\s*=\s*NULL\s+WHERE\s+tenant_id\s*=\s*OLD\.tenant_id\s+AND\s+prior_failure_id\s*=\s*OLD\.id/i,
    );
    expect(orphanCleanupMigrationSql).toMatch(
      /CREATE TRIGGER\s+failures_clear_orphan_proposal\s+BEFORE DELETE ON failures\s+FOR EACH ROW\s+EXECUTE FUNCTION\s+clear_orphaned_failure_rollback_proposal\(\);/i,
    );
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

const liveDatabaseAvailable = await databaseReachable(baseDatabaseUrl);
const describeLive = liveDatabaseAvailable ? describe : describe.skip;

type RowValues = Record<string, string | null>;

interface QueryClient {
  query(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>> }>;
}

async function insertRow(
  client: QueryClient,
  table: string,
  tenantId: string,
  values: RowValues = {},
): Promise<string> {
  const columns = ["tenant_id", ...Object.keys(values)];
  const params: unknown[] = [tenantId, ...Object.values(values)];
  const placeholders = params.map((_, index) => `$${index + 1}`).join(", ");
  const result = await client.query(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders}) RETURNING id`,
    params,
  );
  return String(result.rows[0]?.id);
}

async function insertRowWithTenant(
  pool: PgPool,
  tenantId: string,
  table: string,
  values: RowValues = {},
): Promise<string> {
  return withTenant(pool, tenantId, async (client) => {
    const columns = ["tenant_id", ...Object.keys(values)];
    const params: unknown[] = [tenantId, ...Object.values(values)];
    const placeholders = params.map((_, index) => `$${index + 1}`).join(", ");
    const result = await client.query(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders}) RETURNING id`,
      params,
    );
    return String(result.rows[0]?.id);
  });
}

describeLive("tenant-scoped foreign keys against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_fks_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;

  async function newTenant(label: string): Promise<string> {
    const created = await createTenant(adminPool!, {
      name: `FK ${label}`,
      slug: `fk-${label}-${suffix}-${randomUUID().slice(0, 8)}`,
    });
    return created.id;
  }

  beforeAll(async () => {
    baseAdminPool = createAdminPool(baseDatabaseUrl, { max: 1 });
    await baseAdminPool.query(`CREATE DATABASE ${databaseName}`);

    const testUrl = new URL(baseDatabaseUrl);
    testUrl.pathname = `/${databaseName}`;
    const testUrlText = testUrl.toString();
    const admin = createAdminPool(testUrlText, { max: 2 });
    admin.on("error", () => undefined);
    adminPool = admin;
    const client = await admin.connect();
    try {
      const migrations = await loadMigrations();
      await runMigrations(client as unknown as MigrationClient, migrations);
    } finally {
      client.release();
    }

    applicationPool = createPool(testUrlText);
    applicationPool.on("error", () => undefined);
  }, 60_000);

  afterAll(async () => {
    if (applicationPool !== undefined) {
      await applicationPool.end().catch(() => undefined);
    }
    if (adminPool !== undefined) await adminPool.end().catch(() => undefined);
    if (baseAdminPool !== undefined) {
      await baseAdminPool
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
      await baseAdminPool.end().catch(() => undefined);
    }
  }, 30_000);

  it("gives every tenant table (tenant_id, id) uniqueness and only composite tenant FKs", async () => {
    const uniqueRows = await adminPool!.query(
      `SELECT c.relname AS table_name,
         ARRAY(
           SELECT a.attname
           FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
           JOIN pg_attribute a
             ON a.attrelid = con.conrelid AND a.attnum = k.attnum
           ORDER BY k.ord
         )::text[] AS columns
       FROM pg_constraint con
       JOIN pg_class c ON c.oid = con.conrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE con.contype = 'u'
         AND n.nspname = 'public'
         AND c.relname = ANY($1::text[])`,
      [[...TENANT_TABLES]],
    );
    const uniquesByTable = new Map<string, string[][]>();
    for (const row of uniqueRows.rows) {
      const table = String(row.table_name);
      const columns = (row.columns as string[]).map(String);
      const existing = uniquesByTable.get(table) ?? [];
      existing.push(columns);
      uniquesByTable.set(table, existing);
    }
    for (const table of TENANT_TABLES) {
      expect(uniquesByTable.get(table), table).toContainEqual([
        "tenant_id",
        "id",
      ]);
    }

    const fkRows = await adminPool!.query(
      `SELECT con.conname,
         child.relname AS child_table,
         parent.relname AS parent_table,
         ARRAY(
           SELECT a.attname
           FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
           JOIN pg_attribute a
             ON a.attrelid = con.conrelid AND a.attnum = k.attnum
           ORDER BY k.ord
         )::text[] AS child_columns,
         ARRAY(
           SELECT a.attname
           FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
           JOIN pg_attribute a
             ON a.attrelid = con.confrelid AND a.attnum = k.attnum
           ORDER BY k.ord
         )::text[] AS parent_columns,
         con.confdeltype,
         ARRAY(
           SELECT a.attname
           FROM unnest(con.confdelsetcols) AS c(attnum)
           JOIN pg_attribute a
             ON a.attrelid = con.conrelid AND a.attnum = c.attnum
           ORDER BY a.attname
         )::text[] AS set_null_columns
       FROM pg_constraint con
       JOIN pg_class child ON child.oid = con.conrelid
       JOIN pg_class parent ON parent.oid = con.confrelid
       JOIN pg_namespace cn ON cn.oid = child.relnamespace
       JOIN pg_namespace pn ON pn.oid = parent.relnamespace
       WHERE con.contype = 'f'
         AND cn.nspname = 'public'
         AND pn.nspname = 'public'
         AND child.relname = ANY($1::text[])
         AND parent.relname = ANY($1::text[])`,
      [[...TENANT_TABLES]],
    );
    const fksByName = new Map(
      fkRows.rows.map((row) => [String(row.conname), row]),
    );
    expect([...fksByName.keys()].sort()).toEqual(
      EXPECTED_FOREIGN_KEYS.map((fk) => fk.name).sort(),
    );
    for (const fk of EXPECTED_FOREIGN_KEYS) {
      const row = fksByName.get(fk.name);
      expect(row, fk.name).toBeDefined();
      expect(row?.child_table, fk.name).toBe(fk.child);
      expect(row?.parent_table, fk.name).toBe(fk.parent);
      expect(row?.child_columns, fk.name).toEqual(["tenant_id", fk.column]);
      expect(row?.parent_columns, fk.name).toEqual(["tenant_id", "id"]);
      expect(row?.confdeltype, fk.name).toBe(
        fk.action === "CASCADE" ? "c" : "n",
      );
      expect(row?.set_null_columns, fk.name).toEqual(
        fk.action === "SET NULL" ? [fk.column] : [],
      );
    }
  });

  it("rejects cross-tenant inserts and updates but accepts same-tenant links", async () => {
    const tenantA = await newTenant("insert-a");
    const tenantB = await newTenant("insert-b");
    const parentTables = [...new Set(EXPECTED_FOREIGN_KEYS.map((fk) => fk.parent))];
    const parentsA: Record<string, string> = {};
    const parentsB: Record<string, string> = {};
    for (const parent of parentTables) {
      parentsA[parent] = await insertRow(adminPool!, parent, tenantA);
      parentsB[parent] = await insertRow(adminPool!, parent, tenantB);
    }

    for (const fk of EXPECTED_FOREIGN_KEYS) {
      await expect(
        insertRowWithTenant(applicationPool!, tenantA, fk.child, {
          [fk.column]: parentsB[fk.parent]!,
        }),
        `${fk.name} cross-tenant insert`,
      ).rejects.toMatchObject({ code: "23503" });

      const childId = await insertRowWithTenant(applicationPool!, tenantA, fk.child, {
        [fk.column]: parentsA[fk.parent]!,
      });
      expect(childId, `${fk.name} same-tenant insert`).toMatch(
        /^[0-9a-f-]{36}$/i,
      );

      await expect(
        withTenant(applicationPool!, tenantA, async (client) => {
          await client.query(
            `UPDATE ${fk.child} SET ${fk.column} = $1 WHERE id = $2`,
            [parentsB[fk.parent]!, childId],
          );
        }),
        `${fk.name} cross-tenant update`,
      ).rejects.toMatchObject({ code: "23503" });
    }
  });

  it("preserves cascade and column-scoped set-null delete actions", async () => {
    const tenantId = await newTenant("delete");
    for (const fk of EXPECTED_FOREIGN_KEYS) {
      const parentId = await insertRow(adminPool!, fk.parent, tenantId);
      const extra: RowValues =
        fk.name === "failures_prior_failure_id_fkey"
          ? {
              rollback_proposal: JSON.stringify({ status: "proposed" }),
              rollback_proposed_at: "2026-05-01T12:00:00.000Z",
            }
          : {};
      const childId = await insertRow(adminPool!, fk.child, tenantId, {
        [fk.column]: parentId,
        ...extra,
      });
      await adminPool!.query(`DELETE FROM ${fk.parent} WHERE id = $1`, [parentId]);
      const selectColumns =
        fk.name === "failures_prior_failure_id_fkey"
          ? ["tenant_id", fk.column, "rollback_proposal", "rollback_proposed_at"]
          : ["tenant_id", fk.column];
      const rows = await adminPool!.query(
        `SELECT ${selectColumns.join(", ")} FROM ${fk.child} WHERE id = $1`,
        [childId],
      );
      if (fk.action === "CASCADE") {
        expect(rows.rows, `${fk.name} cascade`).toHaveLength(0);
      } else {
        expect(rows.rows, `${fk.name} row survives`).toHaveLength(1);
        expect(rows.rows[0]?.tenant_id, `${fk.name} keeps tenant`).toBe(tenantId);
        expect(rows.rows[0]?.[fk.column], `${fk.name} clears reference`).toBeNull();
        if (fk.name === "failures_prior_failure_id_fkey") {
          expect(rows.rows[0]?.rollback_proposal, `${fk.name} clears proposal`).toBeNull();
          expect(rows.rows[0]?.rollback_proposed_at, `${fk.name} clears proposed_at`).toBeNull();
        }
      }
    }
  });

  it("upgrades a pre-0016 database by nulling invalid references and keeping rows", async () => {
    const legacyDatabase = `kintsugi_fk_upgrade_${process.pid}_${suffix}`;
    await baseAdminPool!.query(`CREATE DATABASE ${legacyDatabase}`);
    const legacyUrl = new URL(baseDatabaseUrl);
    legacyUrl.pathname = `/${legacyDatabase}`;
    const legacyUrlText = legacyUrl.toString();
    const admin = createAdminPool(legacyUrlText, { max: 2 });
    admin.on("error", () => undefined);

    try {
      const client = await admin.connect();
      let crossRows: Record<string, string> = {};
      let validSessionId = "";
      let validPatchId = "";
      try {
        const all = await loadMigrations();
        const pre = all.filter(
          (migration) => migration.name < "0016_tenant_scoped_foreign_keys.sql",
        );
        await runMigrations(client as unknown as MigrationClient, pre);

        const tenantA = String(
          (
            await client.query(
              `INSERT INTO tenants (name, slug) VALUES ('Legacy A', $1) RETURNING id`,
              [`legacy-a-${suffix}`],
            )
          ).rows[0]?.id,
        );
        const tenantB = String(
          (
            await client.query(
              `INSERT INTO tenants (name, slug) VALUES ('Legacy B', $1) RETURNING id`,
              [`legacy-b-${suffix}`],
            )
          ).rows[0]?.id,
        );

        const userA = await insertRow(client, "users", tenantA);
        const userB = await insertRow(client, "users", tenantB);
        const instanceB = await insertRow(client, "instances", tenantB);
        const failureB = await insertRow(client, "failures", tenantB);
        const diagnosisB = await insertRow(client, "diagnoses", tenantB);
        const patchB = await insertRow(client, "patches", tenantB);

        validSessionId = await insertRow(client, "sessions", tenantA, {
          user_id: userA,
        });
        const failureA = await insertRow(client, "failures", tenantA);
        validPatchId = await insertRow(client, "patches", tenantA, {
          failure_id: failureA,
        });

        crossRows = {
          sessions: await insertRow(client, "sessions", tenantA, {
            user_id: userB,
          }),
          workflows: await insertRow(client, "workflows", tenantA, {
            instance_id: instanceB,
          }),
          failures: await insertRow(client, "failures", tenantA, {
            instance_id: instanceB,
          }),
          diagnoses: await insertRow(client, "diagnoses", tenantA, {
            failure_id: failureB,
          }),
          patches: await insertRow(client, "patches", tenantA, {
            failure_id: failureB,
            diagnosis_id: diagnosisB,
          }),
          replays: await insertRow(client, "replays", tenantA, {
            failure_id: failureB,
            patch_id: patchB,
          }),
          approvals: await insertRow(client, "approvals", tenantA, {
            failure_id: failureB,
            patch_id: patchB,
          }),
          llm_traces: await insertRow(client, "llm_traces", tenantA, {
            failure_id: failureB,
            diagnosis_id: diagnosisB,
          }),
        };

        const report = await runMigrations(client as unknown as MigrationClient, all);
        expect(report).toEqual({
          applied: [
            "0016_tenant_scoped_foreign_keys.sql",
            "0017_tenant_registration.sql",
            "0018_failure_recurrence.sql",
            "0019_failure_orphan_proposal_cleanup.sql",
            "0020_recurrence_scan_indexes.sql",
            "0021_instance_legacy_scope_cleanup.sql",
          ],
          pending: [],
        });

        const checks: Array<[string, string[]]> = [
          ["sessions", ["user_id"]],
          ["workflows", ["instance_id"]],
          ["failures", ["instance_id"]],
          ["diagnoses", ["failure_id"]],
          ["patches", ["failure_id", "diagnosis_id"]],
          ["replays", ["failure_id", "patch_id"]],
          ["approvals", ["failure_id", "patch_id"]],
          ["llm_traces", ["failure_id", "diagnosis_id"]],
        ];
        for (const [table, columns] of checks) {
          const row = await client.query(
            `SELECT tenant_id, ${columns.join(", ")} FROM ${table} WHERE id = $1`,
            [crossRows[table]],
          );
          expect(row.rows, `${table} row survives`).toHaveLength(1);
          expect(String(row.rows[0]?.tenant_id), `${table} tenant kept`).toBe(tenantA);
          for (const column of columns) {
            expect(row.rows[0]?.[column], `${table}.${column} nulled`).toBeNull();
          }
        }

        const validSession = await client.query(
          `SELECT user_id FROM sessions WHERE id = $1`,
          [validSessionId],
        );
        expect(validSession.rows[0]?.user_id, "same-tenant session kept").toBe(userA);
        const validPatch = await client.query(
          `SELECT failure_id FROM patches WHERE id = $1`,
          [validPatchId],
        );
        expect(validPatch.rows[0]?.failure_id, "same-tenant patch kept").not.toBeNull();
      } finally {
        client.release();
      }
    } finally {
      await admin.end().catch(() => undefined);
      await baseAdminPool!
        .query(`DROP DATABASE IF EXISTS ${legacyDatabase} WITH (FORCE)`)
        .catch(() => undefined);
    }
  }, 60_000);

  it("clears pre-existing orphaned rollback proposals when applying migration 0019", async () => {
    const legacyDatabase = `kintsugi_fk_orphan_${process.pid}_${suffix}`;
    await baseAdminPool!.query(`CREATE DATABASE ${legacyDatabase}`);
    const legacyUrl = new URL(baseDatabaseUrl);
    legacyUrl.pathname = `/${legacyDatabase}`;
    const legacyUrlText = legacyUrl.toString();
    const admin = createAdminPool(legacyUrlText, { max: 2 });
    admin.on("error", () => undefined);

    try {
      const client = await admin.connect();
      try {
        const all = await loadMigrations();
        const pre = all.filter(
          (migration) =>
            migration.name < "0019_failure_orphan_proposal_cleanup.sql",
        );
        await runMigrations(client as unknown as MigrationClient, pre);

        const tenantId = String(
          (
            await client.query(
              `INSERT INTO tenants (name, slug) VALUES ('Legacy Orphan', $1) RETURNING id`,
              [`legacy-orphan-${suffix}`],
            )
          ).rows[0]?.id,
        );
        const priorId = await insertRow(client, "failures", tenantId);
        const laterId = await insertRow(client, "failures", tenantId, {
          prior_failure_id: priorId,
          rollback_proposal: JSON.stringify({ status: "proposed" }),
          rollback_proposed_at: "2026-05-01T12:00:00.000Z",
        });

        await client.query("DELETE FROM failures WHERE id = $1", [priorId]);
        const orphan = await client.query(
          `SELECT prior_failure_id, rollback_proposal, rollback_proposed_at
           FROM failures WHERE id = $1`,
          [laterId],
        );
        expect(orphan.rows).toHaveLength(1);
        expect(orphan.rows[0]?.prior_failure_id).toBeNull();
        expect(orphan.rows[0]?.rollback_proposal).not.toBeNull();
        expect(orphan.rows[0]?.rollback_proposed_at).not.toBeNull();

        const report = await runMigrations(
          client as unknown as MigrationClient,
          all,
        );
        expect(report).toEqual({
          applied: [
            "0019_failure_orphan_proposal_cleanup.sql",
            "0020_recurrence_scan_indexes.sql",
            "0021_instance_legacy_scope_cleanup.sql",
          ],
          pending: [],
        });

        const cleared = await client.query(
          `SELECT tenant_id, prior_failure_id, rollback_proposal, rollback_proposed_at
           FROM failures WHERE id = $1`,
          [laterId],
        );
        expect(cleared.rows).toHaveLength(1);
        expect(String(cleared.rows[0]?.tenant_id)).toBe(tenantId);
        expect(cleared.rows[0]?.prior_failure_id).toBeNull();
        expect(cleared.rows[0]?.rollback_proposal).toBeNull();
        expect(cleared.rows[0]?.rollback_proposed_at).toBeNull();
      } finally {
        client.release();
      }
    } finally {
      await admin.end().catch(() => undefined);
      await baseAdminPool!
        .query(`DROP DATABASE IF EXISTS ${legacyDatabase} WITH (FORCE)`)
        .catch(() => undefined);
    }
  }, 60_000);
});
