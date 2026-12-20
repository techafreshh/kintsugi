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
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createReportsRepository } from "../apps/server/src/db/report-repository.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";
import { createReportsService } from "../apps/server/src/reports/index.js";

/**
 * Live reports contract (issue #111): tenant-scoped persistence over real
 * Postgres/RLS, weekly JSON metrics, exact CSV output, patch MTTR fallback,
 * and cross-tenant isolation.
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

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-reports-live-"));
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

const FAILURE_A_VERIFIED = "44444444-4444-4444-8444-444444444401";
const FAILURE_A_OPEN = "44444444-4444-4444-8444-444444444402";
const FAILURE_A_BETA = "44444444-4444-4444-8444-444444444403";
const FAILURE_B = "44444444-4444-4444-8444-444444444404";
const PATCH_A_OPEN = "99999999-9999-4999-8999-999999999401";
const REPLAY_A_PASSED = "88888888-8888-4888-8888-888888888401";
const REPLAY_A_FAILED = "88888888-8888-4888-8888-888888888402";
const REPLAY_A_QUEUED = "88888888-8888-4888-8888-888888888403";
const REPLAY_B_PASSED = "88888888-8888-4888-8888-888888888404";

describeLive("reports against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_reports_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let app: ReturnType<typeof createApp>;
  let auth: TokenAuthService;
  let tenantA = "";
  let tenantB = "";

  async function seedFailure(
    tenantId: string,
    input: {
      id: string;
      workflowId: string | null;
      status: string;
      payload: unknown;
      mttrMs: number | null;
      createdAt: string;
    },
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, workflow_id, execution_id, status, payload,
           error_message, mttr_ms, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6::jsonb, 'reports fixture',
           $7, $8::timestamptz, $8::timestamptz
         )`,
        [
          input.id,
          tenantId,
          input.workflowId,
          `exec-${input.id.slice(-4)}`,
          input.status,
          JSON.stringify(input.payload),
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
        name: "Reports Tenant A",
        slug: `reports-a-${suffix}`,
      })
    ).id;
    tenantB = (
      await createTenant(admin, {
        name: "Reports Tenant B",
        slug: `reports-b-${suffix}`,
      })
    ).id;

    await seedFailure(tenantA, {
      id: FAILURE_A_VERIFIED,
      workflowId: "wf-alpha",
      status: "verified",
      payload: { workflow_name: "Alpha Sync" },
      mttrMs: 120_000,
      createdAt: "2026-03-04T10:00:00.000Z",
    });
    await seedFailure(tenantA, {
      id: FAILURE_A_OPEN,
      workflowId: "wf-alpha",
      status: "new",
      payload: {},
      mttrMs: null,
      createdAt: "2026-03-11T10:00:00.000Z",
    });
    await seedFailure(tenantA, {
      id: FAILURE_A_BETA,
      workflowId: "wf-beta",
      status: "published",
      payload: { workflow: { name: "Beta Flow" } },
      mttrMs: 240_000,
      createdAt: "2026-03-12T10:00:00.000Z",
    });
    await seedPatch(tenantA, {
      id: PATCH_A_OPEN,
      failureId: FAILURE_A_OPEN,
      mttrMs: 180_000,
      createdAt: "2026-03-11T11:00:00.000Z",
    });
    await seedReplay(tenantA, {
      id: REPLAY_A_PASSED,
      failureId: FAILURE_A_VERIFIED,
      status: "passed",
      outcome: "passed",
      createdAt: "2026-03-10T10:00:00.000Z",
    });
    await seedReplay(tenantA, {
      id: REPLAY_A_FAILED,
      failureId: FAILURE_A_OPEN,
      status: "failed",
      outcome: "failed",
      createdAt: "2026-03-11T10:05:00.000Z",
    });
    await seedReplay(tenantA, {
      id: REPLAY_A_QUEUED,
      failureId: FAILURE_A_BETA,
      status: "queued",
      outcome: null,
      result: { status: "queued" },
      createdAt: "2026-03-12T10:05:00.000Z",
    });

    await seedFailure(tenantB, {
      id: FAILURE_B,
      workflowId: "wf-other",
      status: "new",
      payload: { workflow_name: "Other Flow" },
      mttrMs: 60_000,
      createdAt: "2026-03-11T09:00:00.000Z",
    });
    await seedReplay(tenantB, {
      id: REPLAY_B_PASSED,
      failureId: FAILURE_B,
      status: "passed",
      outcome: null,
      result: { outcome: "passed" },
      createdAt: "2026-03-11T09:05:00.000Z",
    });

    auth = new TokenAuthService();
    auth.sessions.set("reports-a", tenantA);
    auth.sessions.set("reports-b", tenantB);
    app = createApp({
      auth,
      artifacts: new ArtifactStore({ root: artifactsRoot }),
      instances: instancesStub,
      capture: captureStub,
      reports: createReportsService({
        repository: createReportsRepository(applicationPool),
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

  it("maps tenant failure rows with workflow names and patch MTTR fallback", async () => {
    const repository = createReportsRepository(applicationPool!);
    const failures = await repository.loadFailures(tenantA);
    expect(failures).toHaveLength(3);
    const open = failures.find((row) => row.id === FAILURE_A_OPEN);
    expect(open).toMatchObject({
      workflowId: "wf-alpha",
      workflowName: null,
      status: "new",
      mttrMs: 180_000,
      createdAt: "2026-03-11T10:00:00.000Z",
    });
    const beta = failures.find((row) => row.id === FAILURE_A_BETA);
    expect(beta?.workflowName).toBe("Beta Flow");
    const replays = await repository.loadReplays(tenantA);
    expect(replays).toHaveLength(3);
    expect(replays.find((row) => row.id === REPLAY_A_PASSED)?.outcome).toBe(
      "passed",
    );
    expect(replays.find((row) => row.id === REPLAY_A_QUEUED)?.outcome).toBeNull();
  });

  it("requires a session for both report endpoints", async () => {
    const json = await app.request("/api/reports/weekly");
    expect(json.status).toBe(401);
    expect(await json.json()).toEqual({ error: "unauthorized" });
    const csv = await app.request("/api/reports/weekly.csv");
    expect(csv.status).toBe(401);
    expect(await csv.json()).toEqual({ error: "unauthorized" });
  });

  it("serves weekly JSON and CSV scoped to tenant A", async () => {
    const response = await app.request("/api/reports/weekly", {
      headers: { cookie: "kintsugi_session=reports-a" },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      failures: 3,
      total_failures: 3,
      fixed_failures: 2,
      fix_rate: 0.6667,
      fix_rate_percent: 66.67,
      mttr_minutes: 3,
      mttr_ms: 180_000,
      replay_accuracy: 0.5,
      replay_accuracy_percent: 50,
      replay_passed: 1,
      replay_total: 2,
    });
    expect(body.top_workflows).toEqual([
      {
        workflow_id: "wf-alpha",
        workflowId: "wf-alpha",
        name: "Alpha Sync",
        failures: 2,
        count: 2,
      },
      {
        workflow_id: "wf-beta",
        workflowId: "wf-beta",
        name: "Beta Flow",
        failures: 1,
        count: 1,
      },
    ]);
    const weeks = body.weeks as Array<Record<string, unknown>>;
    expect(weeks.map((week) => week.week)).toEqual([
      "2026-W11",
      "2026-W10",
    ]);
    expect(weeks[0]).toMatchObject({
      week_start: "2026-03-09",
      failures: 2,
      fixed_failures: 1,
      fix_rate: 0.5,
      mttr_minutes: 3.5,
    });
    expect(weeks[1]).toMatchObject({
      week_start: "2026-03-02",
      failures: 1,
      fixed_failures: 1,
      fix_rate: 1,
      mttr_minutes: 2,
    });
    expect(JSON.stringify(body)).not.toContain("wf-other");
    expect(JSON.stringify(body)).not.toContain("Other Flow");

    const csv = await app.request("/api/reports/weekly.csv", {
      headers: { cookie: "kintsugi_session=reports-a" },
    });
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toBe("text/csv");
    expect(csv.headers.get("content-disposition")).toBe(
      'attachment; filename="weekly-report.csv"',
    );
    const text = await csv.text();
    expect(text.split("\n")[0]).toBe("week,failures,fix_rate,mttr_minutes");
    expect(text).toBe(
      "week,failures,fix_rate,mttr_minutes\n" +
        "2026-W11,2,0.5,3.5\n" +
        "2026-W10,1,1,2\n",
    );
  });

  it("serves tenant B only its own aggregates and leaves tenant A rows absent", async () => {
    const response = await app.request("/api/reports/weekly", {
      headers: { cookie: "kintsugi_session=reports-b" },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      failures: 1,
      fixed_failures: 0,
      fix_rate: 0,
      mttr_minutes: 1,
      mttr_ms: 60_000,
      replay_accuracy: 1,
      replay_passed: 1,
      replay_total: 1,
    });
    expect(body.top_workflows).toEqual([
      {
        workflow_id: "wf-other",
        workflowId: "wf-other",
        name: "Other Flow",
        failures: 1,
        count: 1,
      },
    ]);
    const weeks = body.weeks as Array<Record<string, unknown>>;
    expect(weeks).toHaveLength(1);
    expect(weeks[0]).toMatchObject({
      week: "2026-W11",
      failures: 1,
      fix_rate: 0,
      mttr_minutes: 1,
    });
    expect(JSON.stringify(body)).not.toContain("wf-alpha");
    expect(JSON.stringify(body)).not.toContain("Alpha Sync");

    const csv = await app.request("/api/reports/weekly.csv", {
      headers: { cookie: "kintsugi_session=reports-b" },
    });
    expect(csv.status).toBe(200);
    expect(await csv.text()).toBe(
      "week,failures,fix_rate,mttr_minutes\n2026-W11,1,0,1\n",
    );
  });
});
