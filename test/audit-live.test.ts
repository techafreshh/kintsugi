import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import { createAuditService } from "../apps/server/src/audit/index.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { backfillAuditChain } from "../apps/server/src/db/audit-backfill.js";
import {
  appendAuditEvent,
  createAuditRepository,
} from "../apps/server/src/db/audit-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";
import {
  AUDIT_GENESIS_HASH,
  type AuditChainEvent,
} from "../apps/server/src/security/audit-chain.js";

/**
 * Live audit chain contract (issue #102): migration 0014 columns, chained
 * appends under RLS, HTTP list/verify, cross-tenant isolation, legacy row
 * backfill, and direct-update tamper detection.
 */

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

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-audit-live-"));
afterAll(() => {
  rmSync(artifactsRoot, { recursive: true, force: true });
});

class TokenAuthService implements AuthService {
  readonly sessions = new Map<string, string>();

  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    const tenantId = this.sessions.get(token);
    if (tenantId === undefined) return null;
    return {
      tenantId,
      userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      role: "owner",
    };
  }

  async logout(_token: string, _tenantId: string): Promise<void> {}
}

const instancesStub: InstanceService = {
  async create() {
    throw new Error("unused");
  },
  async list() {
    return [];
  },
  async get() {
    return null;
  },
  async rotateKey() {
    return null;
  },
  async disconnect() {
    return null;
  },
  async authenticateHook() {
    return { status: "not_found" as const };
  },
};

const captureStub = {
  maxPayloadBytes: 1024,
  async capture() {
    return { status: "not_found" as const };
  },
};

describeLive("audit chain against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_audit_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;

  async function newTenant(label: string): Promise<string> {
    const created = await createTenant(adminPool!, {
      name: `Audit ${label}`,
      slug: `audit-${label}-${suffix}-${randomUUID().slice(0, 8)}`,
    });
    return created.id;
  }

  async function appendEvents(
    tenantId: string,
    specs: Array<{
      actor?: string | null;
      action: string;
      payload: Record<string, unknown>;
    }>,
  ): Promise<AuditChainEvent[]> {
    return tenantScope(applicationPool!, tenantId).run(async (client) => {
      const appended: AuditChainEvent[] = [];
      for (const spec of specs) {
        appended.push(
          await appendAuditEvent(client, {
            tenantId,
            actor: spec.actor === undefined ? "owner-1" : spec.actor,
            action: spec.action,
            payload: spec.payload,
          }),
        );
      }
      return appended;
    });
  }

  function makeApp(): {
    app: ReturnType<typeof createApp>;
    auth: TokenAuthService;
    audit: ReturnType<typeof createAuditService>;
  } {
    const auth = new TokenAuthService();
    const audit = createAuditService({
      repository: createAuditRepository(applicationPool!),
    });
    const app = createApp({
      auth,
      artifacts: new ArtifactStore({ root: artifactsRoot }),
      instances: instancesStub,
      capture: captureStub,
      audit,
    });
    return { app, auth, audit };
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

  it("adds migration 0014 audit chain columns", async () => {
    const result = await adminPool!.query(
      `SELECT column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'audit_events'
          AND column_name IN (
            'target', 'before_hash', 'after_hash', 'prev_hash', 'hash'
          )`,
    );
    const found = new Set(result.rows.map((row) => String(row.column_name)));
    for (const column of [
      "target",
      "before_hash",
      "after_hash",
      "prev_hash",
      "hash",
    ]) {
      expect(found.has(column), column).toBe(true);
    }
  });

  it("appends a valid chain and serves list and verify over HTTP", async () => {
    const tenantId = await newTenant("chain");
    const events = await appendEvents(tenantId, [
      {
        action: "status_transition",
        payload: {
          patch_id: "patch-1",
          from: "diagnosed",
          to: "patching",
          stage: "patch",
        },
      },
      {
        action: "status_transition",
        payload: { patch_id: "patch-1", from: "patching", to: "patched" },
      },
      {
        actor: "owner-2",
        action: "approval_approved",
        payload: { patch_id: "patch-2", action: "approve", to: "published" },
      },
    ]);
    expect(events).toHaveLength(3);
    expect(events[0]?.prev_hash).toBe(AUDIT_GENESIS_HASH);
    expect(events[1]?.prev_hash).toBe(events[0]?.hash);
    expect(events[2]?.prev_hash).toBe(events[1]?.hash);
    expect(events[0]?.target).toBe("patch-1");
    expect(events[2]?.target).toBe("patch-2");
    for (const event of events) {
      expect(event.hash).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(events[0]?.before_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(events[0]?.after_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(events[1]?.before_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(events[1]?.after_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(events[2]?.before_hash).toBeNull();
    expect(events[2]?.after_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(events[0]!.created_at < events[1]!.created_at).toBe(true);
    expect(events[1]!.created_at < events[2]!.created_at).toBe(true);

    const { app, auth } = makeApp();
    auth.sessions.set("token-a", tenantId);
    const headers = { cookie: "kintsugi_session=token-a" };

    const verify = await app.request("/api/audit/verify", { headers });
    expect(verify.status).toBe(200);
    expect(await verify.text()).toBe('{"valid":true}');

    const list = await app.request("/api/audit", { headers });
    expect(list.status).toBe(200);
    const body = (await list.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    const listed = body.events as Array<Record<string, unknown>>;
    const aliased = body.audit_events as Array<Record<string, unknown>>;
    expect(listed.map((entry) => entry.id)).toEqual(
      events.map((event) => event.id).reverse(),
    );
    expect(aliased).toEqual(listed);
    for (const entry of listed) {
      expect(entry.timestamp).toBe(entry.created_at);
      expect(entry.hash).toBeTruthy();
      expect(entry.prev_hash).toBeTruthy();
      expect(entry.tenant_id).toBe(tenantId);
    }
  });

  it("isolates tenant A and tenant B audit rows in list and verify", async () => {
    const tenantA = await newTenant("iso-a");
    const tenantB = await newTenant("iso-b");
    const eventsA = await appendEvents(tenantA, [
      { action: "approval_approved", payload: { patch_id: "patch-a1" } },
      { action: "status_transition", payload: { patch_id: "patch-a2" } },
    ]);
    const eventsB = await appendEvents(tenantB, [
      { action: "status_transition", payload: { patch_id: "patch-b1" } },
    ]);

    const { app, auth } = makeApp();
    auth.sessions.set("token-a", tenantA);
    auth.sessions.set("token-b", tenantB);
    const headersA = { cookie: "kintsugi_session=token-a" };
    const headersB = { cookie: "kintsugi_session=token-b" };

    const listA = (await (
      await app.request("/api/audit", { headers: headersA })
    ).json()) as { events: Array<Record<string, unknown>> };
    const listB = (await (
      await app.request("/api/audit", { headers: headersB })
    ).json()) as { events: Array<Record<string, unknown>> };
    expect(listA.events.map((entry) => entry.id)).toEqual(
      eventsA.map((event) => event.id).reverse(),
    );
    expect(listA.events.every((entry) => entry.tenant_id === tenantA)).toBe(true);
    expect(listB.events.map((entry) => entry.id)).toEqual(
      eventsB.map((event) => event.id).reverse(),
    );
    expect(listB.events.every((entry) => entry.tenant_id === tenantB)).toBe(true);

    expect(
      await (await app.request("/api/audit/verify", { headers: headersA })).text(),
    ).toBe('{"valid":true}');
    expect(
      await (await app.request("/api/audit/verify", { headers: headersB })).text(),
    ).toBe('{"valid":true}');
  });

  it("backfills legacy unhashed rows into a valid chain without mutating their fields", async () => {
    const tenantId = await newTenant("backfill");
    const legacyIds = [
      "00000000-0000-4000-8000-0000000000c1",
      "00000000-0000-4000-8000-0000000000c2",
      "00000000-0000-4000-8000-0000000000c3",
    ];
    const legacyPayloads = [
      { patch_id: "patch-legacy", action: "approve", from: "patched" },
      { patch_id: "patch-legacy", action: "publish", from: "patched", to: "published" },
      { patch_id: "patch-legacy", action: "rollback", to: "rolled_back" },
    ];
    const legacyTimestamps = [
      "2026-03-05T09:00:00.000Z",
      "2026-03-05T09:00:00.000Z",
      "2026-03-05T09:05:00.000Z",
    ];
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      for (let index = 0; index < legacyIds.length; index += 1) {
        await client.query(
          `INSERT INTO audit_events (
             id, tenant_id, actor, action, payload, created_at
           ) VALUES ($1, $2, 'owner-1', 'status_transition', $3::jsonb,
                     $4::timestamptz)`,
          [
            legacyIds[index],
            tenantId,
            JSON.stringify(legacyPayloads[index]),
            legacyTimestamps[index],
          ],
        );
      }
    });

    const client = await adminPool!.connect();
    try {
      await client.query("BEGIN");
      try {
        const updated = await backfillAuditChain(client);
        expect(updated).toBeGreaterThanOrEqual(3);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    } finally {
      client.release();
    }

    const rows = await tenantScope(applicationPool!, tenantId).run(
      async (scoped) => {
        const result = await scoped.query(
          `SELECT id, actor, action, payload, created_at, target,
                  before_hash, after_hash, prev_hash, hash
             FROM audit_events
            WHERE tenant_id = $1
            ORDER BY created_at ASC, id ASC`,
          [tenantId],
        );
        return result.rows as Array<Record<string, unknown>>;
      },
    );
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => String(row.id))).toEqual(legacyIds);
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      expect(row.actor).toBe("owner-1");
      expect(row.action).toBe("status_transition");
      expect(row.payload).toEqual(legacyPayloads[index]);
      expect(
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
      ).toBe(legacyTimestamps[index]);
      expect(row.target).toBe("patch-legacy");
      expect(row.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.prev_hash).toBe(
        index === 0 ? AUDIT_GENESIS_HASH : rows[index - 1]?.hash,
      );
    }

    const audit = createAuditService({
      repository: createAuditRepository(applicationPool!),
    });
    expect(await audit.verify(tenantId)).toEqual({ valid: true });

    await appendEvents(tenantId, [
      { action: "status_transition", payload: { patch_id: "patch-legacy", to: "verified" } },
    ]);
    expect(await audit.verify(tenantId)).toEqual({ valid: true });

    const { app, auth } = makeApp();
    auth.sessions.set("token-backfill", tenantId);
    const verify = await app.request("/api/audit/verify", {
      headers: { cookie: "kintsugi_session=token-backfill" },
    });
    expect(verify.status).toBe(200);
    expect(await verify.text()).toBe('{"valid":true}');
  });

  it("backfills pre-0014 rows through the real migration step", async () => {
    const legacyDatabase = `kintsugi_audit_migrate_${process.pid}_${suffix}`;
    await baseAdminPool!.query(`CREATE DATABASE ${legacyDatabase}`);
    const legacyUrl = new URL(baseDatabaseUrl);
    legacyUrl.pathname = `/${legacyDatabase}`;
    const legacyUrlText = legacyUrl.toString();
    const admin = createAdminPool(legacyUrlText, { max: 1 });
    admin.on("error", () => undefined);
    let tenantId = "";
    try {
      const client = await admin.connect();
      try {
        const all = await loadMigrations();
        const pre = all.filter((m) => m.name < "0014_audit_chain.sql");
        await runMigrations(client as unknown as MigrationClient, pre);
        const created = await client.query(
          `INSERT INTO tenants (name, slug)
           VALUES ('Legacy Audit', $1)
           RETURNING id`,
          [`legacy-audit-${suffix}`],
        );
        tenantId = String(created.rows[0]?.id);
        const legacyId = "00000000-0000-4000-8000-0000000000d1";
        await client.query(
          `INSERT INTO audit_events (
             id, tenant_id, actor, action, payload, created_at
           ) VALUES ($1, $2, 'owner-legacy', 'approval_approved', $3::jsonb,
                     '2026-03-05T08:00:00.000Z'::timestamptz)`,
          [
            legacyId,
            tenantId,
            JSON.stringify({
              patch_id: "patch-legacy",
              action: "approve",
              stage: "approval",
            }),
          ],
        );
        const report = await runMigrations(
          client as unknown as MigrationClient,
          all,
        );
        expect(report.applied).toEqual([
          "0014_audit_chain.sql",
          "0015_tenant_registry_privileges.sql",
          "0016_tenant_scoped_foreign_keys.sql",
          "0017_tenant_registration.sql",
          "0018_failure_recurrence.sql",
          "0019_failure_orphan_proposal_cleanup.sql",
          "0020_recurrence_scan_indexes.sql",
          "0021_instance_legacy_scope_cleanup.sql",
        ]);
      } finally {
        client.release();
      }
      const legacyPool = createPool(legacyUrlText);
      legacyPool.on("error", () => undefined);
      try {
        const audit = createAuditService({
          repository: createAuditRepository(legacyPool),
        });
        expect(await audit.verify(tenantId)).toEqual({ valid: true });
        const listed = await audit.list(tenantId);
        expect(listed).toHaveLength(1);
        expect(listed[0]?.action).toBe("approval_approved");
        expect(listed[0]?.prev_hash).toBe(AUDIT_GENESIS_HASH);
        expect(listed[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
      } finally {
        await legacyPool.end().catch(() => undefined);
      }
    } finally {
      await admin.end().catch(() => undefined);
      await baseAdminPool!
        .query(`DROP DATABASE IF EXISTS ${legacyDatabase} WITH (FORCE)`)
        .catch(() => undefined);
    }
  });

  it("detects a direct database update and reports that row id as first_broken_id", async () => {
    const tenantId = await newTenant("tamper");
    const events = await appendEvents(tenantId, [
      { action: "approval_approved", payload: { patch_id: "patch-t", action: "approve" } },
      { action: "status_transition", payload: { patch_id: "patch-t", action: "publish" } },
      { action: "status_transition", payload: { patch_id: "patch-t", action: "rollback" } },
    ]);
    const tampered = events[1] as AuditChainEvent;
    await adminPool!.query(
      `UPDATE audit_events SET actor = 'tampered' WHERE id = $1`,
      [tampered.id],
    );

    const { app, auth, audit } = makeApp();
    auth.sessions.set("token-tamper", tenantId);
    const response = await app.request("/api/audit/verify", {
      headers: { cookie: "kintsugi_session=token-tamper" },
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      `{"valid":false,"first_broken_id":"${tampered.id}"}`,
    );
    expect(await audit.verify(tenantId)).toEqual({
      valid: false,
      first_broken_id: tampered.id,
    });
  });
});
