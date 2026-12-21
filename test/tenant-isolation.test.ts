import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { loadMigrations, runMigrations, type MigrationClient } from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import {
  APP_ROLE,
  TENANT_SETTING,
  withTenant,
  type TenantConnection,
  type TenantPool,
  type TenantQueryResult,
} from "../apps/server/src/db/tenant-context.js";
import {
  findTenantBySlug,
  listTenants,
} from "../apps/server/src/db/tenant.js";
import {
  createTenant,
  createTenantRepository,
  type Failure,
  type Tenant,
  type TenantRepository,
} from "../apps/server/src/db/tenant-repository.js";

/**
 * Tenant isolation contract (issue #85): static migration assertions, unit
 * coverage for the transaction-local tenant context with a fake client, and a
 * live Postgres suite that proves RLS blocks cross-tenant reads and writes.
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
] as const;

const ALL_TABLES = ["tenants", ...TENANT_TABLES] as const;

const migrationSql = readFileSync("apps/server/migrations/0002_tenant_schema.sql", "utf8");
const registryMigrationSql = readFileSync(
  "apps/server/migrations/0015_tenant_registry_privileges.sql",
  "utf8",
);

const TENANT_PREDICATE =
  "tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function policyPattern(table: string): RegExp {
  const predicate = escapeRegExp(TENANT_PREDICATE);
  return new RegExp(
    `CREATE POLICY\\s+${table}_tenant_isolation\\s+ON\\s+${table}[^;]*?` +
      `USING\\s*\\(${predicate}\\)[^;]*?WITH CHECK\\s*\\(${predicate}\\)`,
    "i",
  );
}

describe("tenant schema migration contract", () => {
  it("creates the unscoped tenants table and every tenant-scoped table", () => {
    for (const table of ALL_TABLES) {
      expect(migrationSql, table).toMatch(
        new RegExp(`CREATE TABLE IF NOT EXISTS\\s+${table}\\b`, "i"),
      );
    }
    expect(migrationSql).not.toMatch(/CREATE TABLE IF NOT EXISTS\s+tenants\s*\([^)]*tenant_id/i);
  });

  it("gives every tenant-scoped table a cascading foreign-key tenant_id", () => {
    for (const table of TENANT_TABLES) {
      const tableBlock = new RegExp(
        `CREATE TABLE IF NOT EXISTS\\s+${table}\\s*\\(([\\s\\S]*?)\\);`,
        "i",
      ).exec(migrationSql)?.[1];
      expect(tableBlock, table).toBeDefined();
      expect(tableBlock, table).toMatch(
        /tenant_id\s+uuid\s+NOT NULL\s+REFERENCES tenants\(id\) ON DELETE CASCADE/i,
      );
    }
  });

  it("enables and forces RLS with a tenant policy on every tenant-scoped table", () => {
    for (const table of TENANT_TABLES) {
      expect(migrationSql, `${table} enable`).toMatch(
        new RegExp(`ALTER TABLE\\s+${table}\\s+ENABLE ROW LEVEL SECURITY;`, "i"),
      );
      expect(migrationSql, `${table} force`).toMatch(
        new RegExp(`ALTER TABLE\\s+${table}\\s+FORCE ROW LEVEL SECURITY;`, "i"),
      );
      expect(migrationSql, `${table} policy`).toMatch(policyPattern(table));
    }
    expect(migrationSql).not.toMatch(/CREATE POLICY[^;]*\bON\s+tenants\b/i);
  });

  it("creates a least-privilege app role and grants it DML on all twelve tables", () => {
    expect(migrationSql).toMatch(
      /CREATE ROLE\s+kintsugi_app\s+NOLOGIN\s+NOSUPERUSER\s+NOBYPASSRLS;/i,
    );
    const grantBlock = /GRANT SELECT, INSERT, UPDATE, DELETE ON([\s\S]*?)TO\s+kintsugi_app;/i.exec(
      migrationSql,
    )?.[1];
    expect(grantBlock).toBeDefined();
    for (const table of ALL_TABLES) {
      expect(grantBlock, table).toMatch(new RegExp(`\\b${table}\\b`));
    }
    expect(migrationSql).toMatch(/GRANT USAGE ON SCHEMA public TO kintsugi_app;/i);
  });

  it("revokes direct tenants privileges and grants only the two lookup functions", () => {
    expect(registryMigrationSql).toMatch(
      /REVOKE ALL PRIVILEGES ON TABLE tenants FROM kintsugi_app;/i,
    );
    expect(registryMigrationSql).not.toMatch(
      /GRANT\s+[^;]*\bON\s+(TABLE\s+)?tenants\b[^;]*TO\s+kintsugi_app/i,
    );

    for (const functionName of [
      "kintsugi_list_tenants",
      "kintsugi_find_tenant_by_slug",
    ]) {
      const functionBlock = new RegExp(
        `CREATE OR REPLACE FUNCTION\\s+${functionName}[\\s\\S]*?\\$\\$;`,
        "i",
      ).exec(registryMigrationSql)?.[0];
      expect(functionBlock, functionName).toBeDefined();
      expect(functionBlock, functionName).toMatch(/LANGUAGE sql/i);
      expect(functionBlock, functionName).toMatch(/STABLE/i);
      expect(functionBlock, functionName).toMatch(/SECURITY DEFINER/i);
      expect(functionBlock, functionName).toMatch(
        /SET search_path = pg_catalog, public/i,
      );
      expect(functionBlock, functionName).toMatch(/FROM public\.tenants/i);
    }

    for (const signature of [
      "kintsugi_list_tenants\\(\\)",
      "kintsugi_find_tenant_by_slug\\(text\\)",
    ]) {
      expect(registryMigrationSql).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC;`, "i"),
      );
      expect(registryMigrationSql).toMatch(
        new RegExp(`GRANT EXECUTE ON FUNCTION ${signature} TO kintsugi_app;`, "i"),
      );
    }
    expect(registryMigrationSql).not.toMatch(
      /GRANT EXECUTE ON FUNCTION[^;]*TO PUBLIC/i,
    );
  });
});

class FakeConnection implements TenantConnection {
  readonly executed: Array<{ text: string; params: unknown[] | undefined }> = [];
  released = false;
  private readonly failOn: RegExp | null;
  private readonly failRollback: boolean;

  constructor(options: { failOn?: RegExp; failRollback?: boolean } = {}) {
    this.failOn = options.failOn ?? null;
    this.failRollback = options.failRollback ?? false;
  }

  async query(text: string, params?: unknown[]): Promise<TenantQueryResult> {
    this.executed.push({ text, params });
    if (text === "ROLLBACK" && this.failRollback) {
      throw new Error("rollback failed");
    }
    if (this.failOn !== null && this.failOn.test(text)) {
      throw new Error(`fake failure: ${text}`);
    }
    if (text.includes("RETURNING_VALUE")) {
      return { rows: [{ value: 42 }] };
    }
    return { rows: [] };
  }

  release(): void {
    this.released = true;
  }
}

class FakePool implements TenantPool {
  readonly client: FakeConnection;
  connects = 0;

  constructor(options: { failOn?: RegExp; failRollback?: boolean } = {}) {
    this.client = new FakeConnection(options);
  }

  async connect(): Promise<TenantConnection> {
    this.connects += 1;
    return this.client;
  }
}

const TENANT_ID = "11111111-1111-4111-8111-111111111111";

describe("withTenant", () => {
  it("sets a transaction-local role and tenant, runs work, commits, and releases", async () => {
    const pool = new FakePool();
    const result = await withTenant(pool, TENANT_ID, async (client) => {
      const rows = await client.query("SELECT value FROM RETURNING_VALUE");
      return rows.rows[0]?.value;
    });

    expect(result).toBe(42);
    expect(pool.connects).toBe(1);
    expect(pool.client.released).toBe(true);
    expect(pool.client.executed.map((entry) => entry.text)).toEqual([
      "BEGIN",
      `SET LOCAL ROLE ${APP_ROLE}`,
      `SELECT set_config('${TENANT_SETTING}', $1, true)`,
      "SELECT value FROM RETURNING_VALUE",
      "COMMIT",
    ]);
    expect(pool.client.executed[2]?.params).toEqual([TENANT_ID]);
  });

  it("rolls back and rethrows the work error, then releases the connection", async () => {
    const pool = new FakePool();
    const failure = new Error("work failed");

    await expect(
      withTenant(pool, TENANT_ID, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    const texts = pool.client.executed.map((entry) => entry.text);
    expect(texts).toContain("BEGIN");
    expect(texts).toContain("ROLLBACK");
    expect(texts).not.toContain("COMMIT");
    expect(pool.client.released).toBe(true);
  });

  it("preserves the original error when rollback itself fails", async () => {
    const pool = new FakePool({ failRollback: true });
    const failure = new Error("original");

    await expect(
      withTenant(pool, TENANT_ID, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(pool.client.released).toBe(true);
  });

  it("rejects invalid tenant ids before connecting", async () => {
    for (const badId of ["", "tenant-a", "11111111-1111-4111-8111","' OR 1=1 --"]) {
      const pool = new FakePool();
      await expect(withTenant(pool, badId, async () => "never")).rejects.toThrow(
        /invalid tenant id/i,
      );
      expect(pool.connects, badId).toBe(0);
      expect(pool.client.released, badId).toBe(false);
    }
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

describeLive("tenant isolation against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_iso_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let repoA: TenantRepository;
  let repoB: TenantRepository;
  let tenantA: Tenant;
  let tenantB: Tenant;
  let failureA: Failure;
  let failureB: Failure;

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

    applicationPool = createPool(testUrl.toString());
    applicationPool.on("error", () => undefined);
    tenantA = await createTenant(admin, { name: "Tenant A", slug: "tenant-a" });
    tenantB = await createTenant(admin, { name: "Tenant B", slug: "tenant-b" });
    repoA = createTenantRepository(applicationPool, tenantA.id);
    repoB = createTenantRepository(applicationPool, tenantB.id);
    failureA = await repoA.createFailure({ payload: { executionId: `${suffix}-a` } });
    failureB = await repoB.createFailure({ payload: { executionId: `${suffix}-b` } });
  }, 30_000);

  afterAll(async () => {
    if (applicationPool !== undefined) {
      await applicationPool.end().catch(() => undefined);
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

  it("creates every table and enforces enabled+forced RLS with tenant policies", async () => {
    const admin = adminPool;
    expect(admin).toBeDefined();

    const tableRows = await admin!.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [[...ALL_TABLES]],
    );
    expect(tableRows.rows.map((row) => String(row.table_name)).sort()).toEqual(
      [...ALL_TABLES].sort(),
    );

    const tenantColumnRows = await admin!.query(
      `SELECT table_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'tenant_id'
         AND table_name = ANY($1::text[])`,
      [[...TENANT_TABLES]],
    );
    expect(tenantColumnRows.rows.map((row) => String(row.table_name)).sort()).toEqual(
      [...TENANT_TABLES].sort(),
    );

    const rlsRows = await admin!.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
      [[...TENANT_TABLES]],
    );
    expect(rlsRows.rows).toHaveLength(TENANT_TABLES.length);
    for (const row of rlsRows.rows) {
      expect(row.relrowsecurity, `${String(row.relname)} RLS enabled`).toBe(true);
      expect(row.relforcerowsecurity, `${String(row.relname)} RLS forced`).toBe(true);
    }

    const policyRows = await admin!.query(
      `SELECT tablename, cmd, qual, with_check FROM pg_policies
       WHERE schemaname = 'public' AND tablename = ANY($1::text[])`,
      [[...TENANT_TABLES]],
    );
    expect(policyRows.rows).toHaveLength(TENANT_TABLES.length);
    for (const row of policyRows.rows) {
      expect(String(row.qual), `${String(row.tablename)} USING`).toContain("app.tenant_id");
      expect(String(row.with_check), `${String(row.tablename)} WITH CHECK`).toContain(
        "app.tenant_id",
      );
    }
  });

  it("lists only tenant A's failure and sees 0 rows for tenant B's failure id", async () => {
    const listA = await repoA.listFailures();
    expect(listA.map((failure) => failure.id)).toEqual([failureA.id]);
    expect(listA.every((failure) => failure.tenantId === tenantA.id)).toBe(true);

    const countB = await withTenant(applicationPool!, tenantA.id, async (client) => {
      const result = await client.query(
        "SELECT count(*)::int AS count FROM failures WHERE id = $1",
        [failureB.id],
      );
      return Number(result.rows[0]?.count ?? -1);
    });
    expect(countB).toBe(0);

    const listB = await repoB.listFailures();
    expect(listB.map((failure) => failure.id)).toEqual([failureB.id]);
  });

  it("returns 0 rows to a raw query outside tenant context and leaks no context across transactions", async () => {
    const raw = await applicationPool!.query("SELECT count(*)::int AS count FROM failures");
    expect(Number(raw.rows[0]?.count ?? -1)).toBe(0);

    expect(await repoA.listFailures()).toHaveLength(1);
    const afterTenantWork = await applicationPool!.query(
      "SELECT count(*)::int AS count FROM failures",
    );
    expect(Number(afterTenantWork.rows[0]?.count ?? -1)).toBe(0);
  });

  it("rejects a cross-tenant insert through the policy WITH CHECK", async () => {
    await expect(
      withTenant(applicationPool!, tenantA.id, async (client) => {
        await client.query("INSERT INTO failures (tenant_id, payload) VALUES ($1, '{}'::jsonb)", [
          tenantB.id,
        ]);
      }),
    ).rejects.toThrow(/row-level security/i);
  });

  it("denies direct tenants DML to kintsugi_app while function lookups still work", async () => {
    const admin = adminPool;
    const appPool = applicationPool;
    expect(admin).toBeDefined();
    expect(appPool).toBeDefined();

    for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      const result = await admin!.query(
        "SELECT has_table_privilege('kintsugi_app', 'public.tenants', $1) AS allowed",
        [privilege],
      );
      expect(result.rows[0]?.allowed, privilege).toBe(false);
    }

    const countBefore = await admin!.query(
      "SELECT count(*)::int AS count FROM tenants",
    );
    expect(Number(countBefore.rows[0]?.count ?? -1)).toBe(2);

    const attempts: Array<{ label: string; text: string; params?: unknown[] }> = [
      {
        label: "SELECT",
        text: "SELECT id, name, slug, created_at FROM tenants",
      },
      {
        label: "INSERT",
        text: "INSERT INTO tenants (name, slug) VALUES ($1, $2)",
        params: ["Intruder", `intruder-${suffix}`],
      },
      {
        label: "UPDATE",
        text: "UPDATE tenants SET name = $1 WHERE slug = $2",
        params: ["Intruder", "tenant-a"],
      },
      {
        label: "DELETE",
        text: "DELETE FROM tenants WHERE slug = $1",
        params: ["tenant-a"],
      },
    ];
    for (const attempt of attempts) {
      await expect(
        appPool!.query(attempt.text, attempt.params),
        attempt.label,
      ).rejects.toThrow(/permission denied/i);
    }

    const countAfter = await admin!.query(
      "SELECT count(*)::int AS count FROM tenants",
    );
    expect(Number(countAfter.rows[0]?.count ?? -1)).toBe(2);

    const listed = await listTenants(appPool!);
    expect(listed.map((tenant) => tenant.slug).sort()).toEqual([
      "tenant-a",
      "tenant-b",
    ]);
    const found = await findTenantBySlug(appPool!, "tenant-a");
    expect(found).not.toBeNull();
    expect(found?.id).toBe(tenantA.id);
    expect(found?.name).toBe("Tenant A");
    expect(found?.slug).toBe("tenant-a");
    expect(await findTenantBySlug(appPool!, "missing-tenant")).toBeNull();
  });
});
