import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createOverviewRepository } from "../apps/server/src/db/overview-repository.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";
import { createOverviewService } from "../apps/server/src/overview/index.js";

/**
 * Live overview contract (issue #412): tenant-scoped persistence over real
 * Postgres/RLS, payload workflow-name extraction, patch MTTR fallback, replay
 * instance joins, aggregated route output, instance filtering, and isolation.
 */

const baseDatabaseUrl = resolveDatabaseUrl(process.env);
const NOW = "2026-03-11T15:00:00.000Z";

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

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-overview-live-"));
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

const INSTANCE_A1 = "33333333-3333-4333-8333-333333333301";
const INSTANCE_A2 = "33333333-3333-4333-8333-333333333302";
const INSTANCE_B1 = "33333333-3333-4333-8333-333333333303";
const FAILURE_A1 = "44444444-4444-4444-8444-444444444401";
const FAILURE_A2 = "44444444-4444-4444-8444-444444444402";
const FAILURE_A3 = "44444444-4444-4444-8444-444444444403";
const FAILURE_A4 = "44444444-4444-4444-8444-444444444404";
const FAILURE_A5 = "44444444-4444-4444-8444-444444444405";
const FAILURE_B1 = "44444444-4444-4444-8444-444444444406";
const PATCH_A2 = "99999999-9999-4999-8999-999999999401";
const REPLAY_A1 = "88888888-8888-4888-8888-888888888401";
const REPLAY_A2 = "88888888-8888-4888-8888-888888888402";
const REPLAY_A3 = "88888888-8888-4888-8888-888888888403";
const REPLAY_A4 = "88888888-8888-4888-8888-888888888404";
const REPLAY_B1 = "88888888-8888-4888-8888-888888888405";

describeLive("overview against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_overview_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let app: ReturnType<typeof createApp>;
  let auth: TokenAuthService;
  let tenantA = "";
  let tenantB = "";

  async function seedInstance(
    tenantId: string,
    input: {
      id: string;
      name: string;
      status: string;
      healthStatus: string | null;
      createdAt: string;
    },
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO instances (
           id, tenant_id, name, status, health_status, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz)`,
        [
          input.id,
          tenantId,
          input.name,
          input.status,
          input.healthStatus,
          input.createdAt,
        ],
      );
    });
  }

  async function seedFailure(
    tenantId: string,
    input: {
      id: string;
      instanceId: string | null;
      workflowId: string | null;
      status: string;
      payload: unknown;
      errorMessage: string | null;
      mttrMs: number | null;
      createdAt: string;
    },
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, instance_id, workflow_id, execution_id, status,
           payload, error_message, mttr_ms, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9,
           $10::timestamptz, $10::timestamptz
         )`,
        [
          input.id,
          tenantId,
          input.instanceId,
          input.workflowId,
          `exec-${input.id.slice(-4)}`,
          input.status,
          JSON.stringify(input.payload),
          input.errorMessage,
          input.mttrMs,
          input.createdAt,
        ],
      );
    });
  }

  async function seedPatch(
    tenantId: string,
    input: {
      id: string;
      failureId: string;
      mttrMs: number;
      createdAt: string;
    },
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO patches (
           id, tenant_id, failure_id, status, risk_level, patch, mttr_ms,
           created_at, updated_at
         ) VALUES (
           $1, $2, $3, 'published', 'low', '{}'::jsonb, $4,
           $5::timestamptz, $5::timestamptz
         )`,
        [
          input.id,
          tenantId,
          input.failureId,
          input.mttrMs,
          input.createdAt,
        ],
      );
    });
  }

  async function seedReplay(
    tenantId: string,
    input: {
      id: string;
      failureId: string;
      status: string;
      outcome: string | null;
      result?: unknown;
      createdAt: string;
    },
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO replays (
           id, tenant_id, failure_id, status, outcome, result, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)`,
        [
          input.id,
          tenantId,
          input.failureId,
          input.status,
          input.outcome,
          JSON.stringify(input.result ?? {}),
          input.createdAt,
        ],
      );
    });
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

    tenantA = (
      await createTenant(admin, {
        name: "Overview Tenant A",
        slug: `overview-a-${suffix}`,
      })
    ).id;
    tenantB = (
      await createTenant(admin, {
        name: "Overview Tenant B",
        slug: `overview-b-${suffix}`,
      })
    ).id;

    await seedInstance(tenantA, {
      id: INSTANCE_A1,
      name: "Production n8n",
      status: "active",
      healthStatus: "healthy",
      createdAt: "2026-03-01T09:00:00.000Z",
    });
    await seedInstance(tenantA, {
      id: INSTANCE_A2,
      name: "Staging n8n",
      status: "active",
      healthStatus: "unreachable",
      createdAt: "2026-03-02T09:00:00.000Z",
    });
    await seedInstance(tenantB, {
      id: INSTANCE_B1,
      name: "Other Tenant n8n",
      status: "active",
      healthStatus: "healthy",
      createdAt: "2026-03-01T09:00:00.000Z",
    });

    await seedFailure(tenantA, {
      id: FAILURE_A1,
      instanceId: INSTANCE_A1,
      workflowId: "wf-alpha",
      status: "verified",
      payload: { workflow_name: "Alpha Sync" },
      errorMessage: "Alpha error",
      mttrMs: 840_000,
      createdAt: "2026-03-10T09:10:00.000Z",
    });
    await seedFailure(tenantA, {
      id: FAILURE_A2,
      instanceId: INSTANCE_A1,
      workflowId: "wf-alpha",
      status: "patched",
      payload: {},
      errorMessage: "Patched error",
      mttrMs: null,
      createdAt: "2026-03-09T14:20:00.000Z",
    });
    await seedFailure(tenantA, {
      id: FAILURE_A3,
      instanceId: INSTANCE_A2,
      workflowId: "wf-beta",
      status: "diagnosed",
      payload: { workflow: { name: "Beta Flow" } },
      errorMessage: "Beta error",
      mttrMs: null,
      createdAt: "2026-03-08T11:05:00.000Z",
    });
    await seedFailure(tenantA, {
      id: FAILURE_A4,
      instanceId: INSTANCE_A1,
      workflowId: "wf-gamma",
      status: "awaiting_approval",
      payload: { body: { workflowName: "Gamma Flow" } },
      errorMessage: "Gamma error",
      mttrMs: 60_000,
      createdAt: "2026-03-08T10:00:00.000Z",
    });
    await seedFailure(tenantA, {
      id: FAILURE_A5,
      instanceId: INSTANCE_A1,
      workflowId: "wf-alpha",
      status: "new",
      payload: { workflow_name: "Alpha Sync" },
      errorMessage: "Fresh error",
      mttrMs: null,
      createdAt: "2026-03-11T10:00:00.000Z",
    });
    await seedFailure(tenantB, {
      id: FAILURE_B1,
      instanceId: INSTANCE_B1,
      workflowId: "wf-other",
      status: "new",
      payload: { workflow_name: "Other Flow" },
      errorMessage: "Other error",
      mttrMs: 60_000,
      createdAt: "2026-03-11T09:00:00.000Z",
    });
    await seedPatch(tenantA, {
      id: PATCH_A2,
      failureId: FAILURE_A2,
      mttrMs: 180_000,
      createdAt: "2026-03-09T14:30:00.000Z",
    });
    await seedReplay(tenantA, {
      id: REPLAY_A1,
      failureId: FAILURE_A1,
      status: "passed",
      outcome: "passed",
      createdAt: "2026-03-10T09:20:00.000Z",
    });
    await seedReplay(tenantA, {
      id: REPLAY_A2,
      failureId: FAILURE_A2,
      status: "failed",
      outcome: "failed",
      createdAt: "2026-03-09T14:25:00.000Z",
    });
    await seedReplay(tenantA, {
      id: REPLAY_A3,
      failureId: FAILURE_A3,
      status: "queued",
      outcome: null,
      result: { status: "queued" },
      createdAt: "2026-03-08T11:06:00.000Z",
    });
    await seedReplay(tenantA, {
      id: REPLAY_A4,
      failureId: FAILURE_A2,
      status: "passed",
      outcome: null,
      result: { outcome: "passed" },
      createdAt: "2026-03-09T14:26:00.000Z",
    });
    await seedReplay(tenantB, {
      id: REPLAY_B1,
      failureId: FAILURE_B1,
      status: "passed",
      outcome: null,
      result: { outcome: "passed" },
      createdAt: "2026-03-11T09:05:00.000Z",
    });

    auth = new TokenAuthService();
    auth.sessions.set("overview-a", tenantA);
    auth.sessions.set("overview-b", tenantB);
    app = createApp({
      auth,
      artifacts: new ArtifactStore({ root: artifactsRoot }),
      instances: instancesStub,
      capture: captureStub,
      overview: createOverviewService({
        repository: createOverviewRepository(applicationPool),
        now: () => NOW,
      }),
    });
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

  it("maps tenant rows with payload names, patch MTTR fallback, and replay instance joins", async () => {
    const repository = createOverviewRepository(applicationPool!);
    const failures = await repository.loadFailures(tenantA);
    expect(failures).toHaveLength(5);
    const patched = failures.find((row) => row.id === FAILURE_A2);
    expect(patched).toMatchObject({
      instanceId: INSTANCE_A1,
      workflowId: "wf-alpha",
      workflowName: null,
      status: "patched",
      errorMessage: "Patched error",
      mttrMs: 180_000,
      createdAt: "2026-03-09T14:20:00.000Z",
    });
    const fresh = failures.find((row) => row.id === FAILURE_A5);
    expect(fresh?.workflowName).toBe("Alpha Sync");
    expect(fresh?.mttrMs).toBeNull();
    const beta = failures.find((row) => row.id === FAILURE_A3);
    expect(beta?.workflowName).toBe("Beta Flow");
    const gamma = failures.find((row) => row.id === FAILURE_A4);
    expect(gamma?.workflowName).toBe("Gamma Flow");

    const replays = await repository.loadReplays(tenantA);
    expect(replays).toHaveLength(4);
    expect(replays.find((row) => row.id === REPLAY_A1)).toMatchObject({
      instanceId: INSTANCE_A1,
      outcome: "passed",
    });
    expect(replays.find((row) => row.id === REPLAY_A3)).toMatchObject({
      instanceId: INSTANCE_A2,
      outcome: null,
    });
    expect(replays.find((row) => row.id === REPLAY_A4)?.outcome).toBe("passed");

    const instances = await repository.loadInstances(tenantA);
    expect(instances).toEqual([
      {
        id: INSTANCE_A1,
        label: "Production n8n",
        status: "active",
        healthStatus: "healthy",
      },
      {
        id: INSTANCE_A2,
        label: "Staging n8n",
        status: "active",
        healthStatus: "unreachable",
      },
    ]);
  });

  it("isolates repository reads per tenant under RLS", async () => {
    const repository = createOverviewRepository(applicationPool!);
    const failuresB = await repository.loadFailures(tenantB);
    expect(failuresB.map((row) => row.id)).toEqual([FAILURE_B1]);
    expect(JSON.stringify(failuresB)).not.toContain("Alpha Sync");
    const replaysB = await repository.loadReplays(tenantB);
    expect(replaysB.map((row) => row.id)).toEqual([REPLAY_B1]);
    const instancesB = await repository.loadInstances(tenantB);
    expect(instancesB.map((row) => row.id)).toEqual([INSTANCE_B1]);
  });

  it("requires a session for the overview route", async () => {
    const response = await app.request("/api/overview");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  it("serves the aggregated overview for tenant A with full instance list", async () => {
    const response = await app.request("/api/overview", {
      headers: { cookie: "kintsugi_session=overview-a" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      generated_at: NOW,
      instance_id: null,
      failures_24h: 1,
      failures_7d: 5,
      fix_ready: 2,
      replay_passed: 2,
      replay_total: 3,
      verified: 1,
      mttr_minutes: 6,
      mttr_ms: 360_000,
    });
    const top = body.top_workflows as Array<Record<string, unknown>>;
    expect(top.map((workflow) => workflow.workflow_id)).toEqual([
      "wf-alpha",
      "wf-beta",
      "wf-gamma",
    ]);
    expect(top[0]).toMatchObject({
      name: "Alpha Sync",
      failures: 3,
      count: 3,
    });
    const recent = body.recent as Array<Record<string, unknown>>;
    expect(recent.map((item) => item.id)).toEqual([
      FAILURE_A5,
      FAILURE_A1,
      FAILURE_A2,
      FAILURE_A3,
      FAILURE_A4,
    ]);
    const inbox = body.inbox as Array<Record<string, unknown>>;
    expect(inbox.map((item) => item.id)).toEqual([
      FAILURE_A2,
      FAILURE_A3,
      FAILURE_A4,
    ]);
    const instances = body.instances as Array<Record<string, unknown>>;
    expect(instances.map((instance) => instance.id)).toEqual([
      INSTANCE_A1,
      INSTANCE_A2,
    ]);
    expect(JSON.stringify(body)).not.toContain("Other Flow");
  });

  it("filters failures and replays by instance while keeping the switcher list", async () => {
    const response = await app.request(
      `/api/overview?instance=${INSTANCE_A2}`,
      { headers: { cookie: "kintsugi_session=overview-a" } },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      instance_id: INSTANCE_A2,
      failures_24h: 0,
      failures_7d: 1,
      fix_ready: 0,
      replay_passed: 0,
      replay_total: 0,
      verified: 0,
      mttr_minutes: 0,
      mttr_ms: null,
    });
    expect(
      (body.recent as Array<Record<string, unknown>>).map((item) => item.id),
    ).toEqual([FAILURE_A3]);
    expect(
      (body.top_workflows as Array<Record<string, unknown>>).map(
        (workflow) => workflow.workflow_id,
      ),
    ).toEqual(["wf-beta"]);
    expect(body.instances).toHaveLength(2);

    const unknown = await app.request(
      "/api/overview?instance=99999999-9999-4999-8999-999999999999",
      { headers: { cookie: "kintsugi_session=overview-a" } },
    );
    expect(unknown.status).toBe(200);
    const unknownBody = (await unknown.json()) as Record<string, unknown>;
    expect(unknownBody.recent).toEqual([]);
    expect(unknownBody.instances).toHaveLength(2);
  });

  it("rejects a malformed instance id with 400", async () => {
    const response = await app.request("/api/overview?instance=not-a-uuid", {
      headers: { cookie: "kintsugi_session=overview-a" },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });
});
