import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import { createAuthService } from "../apps/server/src/auth/service.js";
import { hashSessionToken } from "../apps/server/src/auth/session.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { createAuthRepository } from "../apps/server/src/db/auth-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createFailuresRepository } from "../apps/server/src/db/repositories/failures.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import {
  computeFailureFingerprint,
  createFailureService,
} from "../apps/server/src/failures/index.js";
import type {
  HookAuthResult,
  InstanceService,
} from "../apps/server/src/instances/service.js";

/**
 * Failure API live contract (issue #93): tenant-scoped list filters and
 * detail joins, cross-tenant isolation, idempotent dismissal with one audit
 * write, and guarded transitions leaving terminal rows unchanged.
 */

const baseDatabaseUrl = resolveDatabaseUrl(process.env);

const INSTANCE_A = "33333333-3333-4333-8333-333333333331";
const FAILURE_NEW = "44444444-4444-4444-8444-444444444441";
const FAILURE_DISMISSED = "44444444-4444-4444-8444-444444444442";
const FAILURE_VERIFIED = "44444444-4444-4444-8444-444444444443";
const FAILURE_B = "44444444-4444-4444-8444-444444444444";
const FAILURE_DISMISS_TARGET = "44444444-4444-4444-8444-444444444445";
const FAILURE_TRANSITION_TARGET = "44444444-4444-4444-8444-444444444446";
const DIAG_OLD = "66666666-6666-4666-8666-666666666661";
const DIAG_LATEST = "66666666-6666-4666-8666-666666666662";
const PATCH_ID = "77777777-7777-4777-8777-777777777771";
const REPLAY_ID = "88888888-8888-4888-8888-888888888881";
const AUDIT_ID = "99999999-9999-4999-8999-999999999991";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const USER_B = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const TOKEN_A = "failures-live-session-a";
const TOKEN_B = "failures-live-session-b";

const timeline = [
  {
    name: "HTTP Request",
    type: "n8n-nodes-base.httpRequest",
    status: "error",
    items_in: 0,
    items_out: 1,
    error_message: "request timed out",
  },
  {
    name: "Set Values",
    type: "n8n-nodes-base.set",
    status: "not_run",
    items_in: 1,
    items_out: 0,
    error_message: null,
  },
];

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

interface SeedFailureInput {
  id: string;
  tenantId: string;
  instanceId?: string | null;
  workflowId: string | null;
  status: string;
  payload: unknown;
  errorMessage?: string | null;
  timeline?: unknown;
  createdAt: string;
  updatedAt?: string;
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
  async authenticateHook(): Promise<HookAuthResult> {
    return { status: "not_found" };
  },
};

const captureStub = {
  maxPayloadBytes: 1024,
  async capture() {
    return { status: "not_found" as const };
  },
};

describeLive("failure API against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_failures_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let artifactsRoot = "";
  let app: ReturnType<typeof createApp>;
  let tenantA = "";
  let tenantB = "";

  async function seedFailure(client: {
    query(text: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
  }, input: SeedFailureInput): Promise<void> {
    await client.query(
      `INSERT INTO failures (
         id, tenant_id, instance_id, workflow_id, execution_id, status,
         payload, error_message, timeline, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10::timestamptz, $11::timestamptz)`,
      [
        input.id,
        input.tenantId,
        input.instanceId ?? null,
        input.workflowId,
        `exec-${input.id.slice(-4)}`,
        input.status,
        JSON.stringify(input.payload),
        input.errorMessage ?? null,
        input.timeline === undefined || input.timeline === null
          ? null
          : JSON.stringify(input.timeline),
        input.createdAt,
        input.updatedAt ?? input.createdAt,
      ],
    );
  }

  async function createTenantSession(
    tenantId: string,
    userId: string,
    email: string,
    token: string,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO users (id, tenant_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, 'owner', NULL)`,
        [userId, tenantId, email, "Failures Live"],
      );
      await client.query(
        `INSERT INTO sessions (tenant_id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [
          tenantId,
          userId,
          hashSessionToken(token),
          new Date(Date.now() + 3600_000),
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

    const createdA = await createTenant(admin, {
      name: "Failures Tenant A",
      slug: `failures-a-${suffix}`,
    });
    const createdB = await createTenant(admin, {
      name: "Failures Tenant B",
      slug: `failures-b-${suffix}`,
    });
    tenantA = createdA.id;
    tenantB = createdB.id;

    await createTenantSession(tenantA, USER_A, `failures-a-${suffix}@example.test`, TOKEN_A);
    await createTenantSession(tenantB, USER_B, `failures-b-${suffix}@example.test`, TOKEN_B);

    await tenantScope(applicationPool, tenantA).run(async (scoped) => {
      await scoped.query(
        `INSERT INTO instances (id, tenant_id, name, status)
         VALUES ($1, $2, 'Failures Instance A', 'active')`,
        [INSTANCE_A, tenantA],
      );
      await seedFailure(scoped, {
        id: FAILURE_NEW,
        tenantId: tenantA,
        instanceId: INSTANCE_A,
        workflowId: "wf-alpha",
        status: "new",
        payload: {
          execution_id: `exec-${FAILURE_NEW.slice(-4)}`,
          lastNodeExecuted: "HTTP Request",
          failure_class: "TimeoutError",
        },
        errorMessage: "request timed out",
        timeline,
        createdAt: "2026-01-02T10:00:00.000Z",
      });
      await seedFailure(scoped, {
        id: FAILURE_DISMISSED,
        tenantId: tenantA,
        workflowId: "wf-beta",
        status: "dismissed",
        payload: { lastNodeExecuted: "Set Values" },
        errorMessage: "dismissed failure",
        createdAt: "2026-01-05T10:00:00.000Z",
      });
      await seedFailure(scoped, {
        id: FAILURE_VERIFIED,
        tenantId: tenantA,
        workflowId: "wf-gamma",
        status: "verified",
        payload: { error_class: "TimeoutError" },
        errorMessage: "verified failure",
        createdAt: "2026-01-08T10:00:00.000Z",
      });
      await seedFailure(scoped, {
        id: FAILURE_DISMISS_TARGET,
        tenantId: tenantA,
        workflowId: "wf-dismiss",
        status: "new",
        payload: { lastNodeExecuted: "Dismiss Node" },
        createdAt: "2026-01-09T10:00:00.000Z",
      });
      await seedFailure(scoped, {
        id: FAILURE_TRANSITION_TARGET,
        tenantId: tenantA,
        workflowId: "wf-transition",
        status: "new",
        payload: { lastNodeExecuted: "Transition Node" },
        createdAt: "2026-01-10T10:00:00.000Z",
      });

      await scoped.query(
        `INSERT INTO diagnoses (
           id, tenant_id, failure_id, failure_class, summary, confidence, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
        [
          DIAG_OLD,
          tenantA,
          FAILURE_NEW,
          "ConnectionError",
          "older diagnosis",
          0.4,
          "2026-01-02T11:00:00.000Z",
        ],
      );
      await scoped.query(
        `INSERT INTO diagnoses (
           id, tenant_id, failure_id, failure_class, summary, confidence, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
        [
          DIAG_LATEST,
          tenantA,
          FAILURE_NEW,
          "TimeoutError",
          "upstream timed out",
          0.92,
          "2026-01-02T12:00:00.000Z",
        ],
      );
      await scoped.query(
        `INSERT INTO patches (
           id, tenant_id, failure_id, diagnosis_id, status, patch, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz, $7::timestamptz)`,
        [
          PATCH_ID,
          tenantA,
          FAILURE_NEW,
          DIAG_LATEST,
          "proposed",
          JSON.stringify({ changes: [{ node: "HTTP Request" }] }),
          "2026-01-02T13:00:00.000Z",
        ],
      );
      await scoped.query(
        `INSERT INTO replays (
           id, tenant_id, failure_id, patch_id, status, result, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)`,
        [
          REPLAY_ID,
          tenantA,
          FAILURE_NEW,
          PATCH_ID,
          "passed",
          JSON.stringify({ ok: true }),
          "2026-01-02T14:00:00.000Z",
        ],
      );
      await scoped.query(
        `INSERT INTO audit_events (
           id, tenant_id, actor, action, payload, created_at
         ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)`,
        [
          AUDIT_ID,
          tenantA,
          "api",
          "status_transition",
          JSON.stringify({
            failure_id: FAILURE_NEW,
            from: "received",
            to: "new",
            stage: "capture",
          }),
          "2026-01-02T10:30:00.000Z",
        ],
      );
    });

    await tenantScope(applicationPool, tenantB).run(async (scoped) => {
      await seedFailure(scoped, {
        id: FAILURE_B,
        tenantId: tenantB,
        workflowId: "wf-beta",
        status: "dismissed",
        payload: {},
        createdAt: "2026-01-05T10:00:00.000Z",
      });
    });

    artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-failures-live-"));
    const auth = createAuthService({
      repository: createAuthRepository(applicationPool),
    });
    app = createApp({
      auth,
      artifacts: new ArtifactStore({ root: artifactsRoot }),
      instances: instancesStub,
      capture: captureStub,
      failures: createFailureService({
        repository: createFailuresRepository(applicationPool),
      }),
    });
  }, 60_000);

  afterAll(async () => {
    if (applicationPool !== undefined) await applicationPool.end().catch(() => undefined);
    if (adminPool !== undefined) await adminPool.end().catch(() => undefined);
    if (artifactsRoot !== "") {
      rmSync(artifactsRoot, { recursive: true, force: true });
    }
    if (baseAdminPool !== undefined) {
      await baseAdminPool
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
      await baseAdminPool.end().catch(() => undefined);
    }
  }, 30_000);

  const headersA = () => ({ cookie: `kintsugi_session=${TOKEN_A}` });
  const headersB = () => ({ cookie: `kintsugi_session=${TOKEN_B}` });

  it("isolates list results by tenant and applies status, instance, workflow, and date filters", async () => {
    const unauthorized = await app.request("/api/failures");
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toEqual({ error: "unauthorized" });

    const allA = await app.request("/api/failures", { headers: headersA() });
    expect(allA.status).toBe(200);
    const allABody = (await allA.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(allABody.failures.map((failure) => failure.id).sort()).toEqual(
      [
        FAILURE_NEW,
        FAILURE_DISMISSED,
        FAILURE_VERIFIED,
        FAILURE_DISMISS_TARGET,
        FAILURE_TRANSITION_TARGET,
      ].sort(),
    );
    for (const failure of allABody.failures) {
      expect(failure.tenant_id).toBe(tenantA);
      expect(failure.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    }
    const labelled = allABody.failures.find(
      (failure) => failure.id === FAILURE_NEW,
    );
    expect(labelled?.instance_label).toBe("Failures Instance A");
    const unlinked = allABody.failures.find(
      (failure) => failure.id === FAILURE_DISMISSED,
    );
    expect(unlinked?.instance_label).toBeNull();

    const dismissedA = await app.request("/api/failures?status=dismissed", {
      headers: headersA(),
    });
    expect(dismissedA.status).toBe(200);
    const dismissedABody = (await dismissedA.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(dismissedABody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_DISMISSED,
    ]);

    const dismissedB = await app.request("/api/failures?status=dismissed", {
      headers: headersB(),
    });
    const dismissedBBody = (await dismissedB.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(dismissedBBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_B,
    ]);

    const byInstance = await app.request(
      `/api/failures?instance=${INSTANCE_A}`,
      { headers: headersA() },
    );
    const byInstanceBody = (await byInstance.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(byInstanceBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_NEW,
    ]);

    const byWorkflow = await app.request("/api/failures?workflow=wf-beta", {
      headers: headersA(),
    });
    const byWorkflowBody = (await byWorkflow.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(byWorkflowBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_DISMISSED,
    ]);

    const byDate = await app.request(
      "/api/failures?from=2026-01-05&to=2026-01-05",
      { headers: headersA() },
    );
    const byDateBody = (await byDate.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(byDateBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_DISMISSED,
    ]);

    const invalidDate = await app.request("/api/failures?from=bad-date", {
      headers: headersA(),
    });
    expect(invalidDate.status).toBe(400);
    expect(await invalidDate.json()).toEqual({ error: "invalid_request" });
  });

  it("returns detail joins, latest diagnosis, deterministic fingerprint, and hides other tenants", async () => {
    const response = await app.request(`/api/failures/${FAILURE_NEW}`, {
      headers: headersA(),
    });
    expect(response.status).toBe(200);
    const detail = (await response.json()) as Record<string, unknown>;
    const expectedFingerprint = computeFailureFingerprint({
      workflowId: "wf-alpha",
      lastNode: "HTTP Request",
      errorClass: "TimeoutError",
    });
    expect(detail).toMatchObject({
      id: FAILURE_NEW,
      tenant_id: tenantA,
      instance_id: INSTANCE_A,
      instance_label: "Failures Instance A",
      workflow_id: "wf-alpha",
      status: "new",
      fingerprint: expectedFingerprint,
    });
    expect(detail.timeline).toEqual(timeline);
    expect(detail.diagnosis).toMatchObject({
      id: DIAG_LATEST,
      failure_class: "TimeoutError",
      summary: "upstream timed out",
    });
    expect(detail.patches).toEqual([
      expect.objectContaining({ id: PATCH_ID, status: "proposed" }),
    ]);
    expect(detail.replays).toEqual([
      expect.objectContaining({ id: REPLAY_ID, status: "passed" }),
    ]);
    expect(detail.audit_summary).toMatchObject({
      total: 1,
      latest_at: "2026-01-02T10:30:00.000Z",
      events: [
        expect.objectContaining({
          id: AUDIT_ID,
          action: "status_transition",
          payload: expect.objectContaining({
            failure_id: FAILURE_NEW,
            from: "received",
            to: "new",
          }),
        }),
      ],
    });

    const crossTenant = await app.request(`/api/failures/${FAILURE_NEW}`, {
      headers: headersB(),
    });
    expect(crossTenant.status).toBe(404);
    expect(await crossTenant.json()).toEqual({ error: "not_found" });

    const unlinkedDetail = await app.request(
      `/api/failures/${FAILURE_DISMISSED}`,
      { headers: headersA() },
    );
    expect(unlinkedDetail.status).toBe(200);
    expect(await unlinkedDetail.json()).toMatchObject({
      id: FAILURE_DISMISSED,
      instance_id: null,
      instance_label: null,
    });

    const malformed = await app.request("/api/failures/not-a-uuid", {
      headers: headersA(),
    });
    expect(malformed.status).toBe(404);
    expect(await malformed.json()).toEqual({ error: "not_found" });
  });

  it("dismisses idempotently, persists the status, and records one audit event", async () => {
    const unauthorized = await app.request(
      `/api/failures/${FAILURE_DISMISS_TARGET}/dismiss`,
      { method: "POST" },
    );
    expect(unauthorized.status).toBe(401);

    const first = await app.request(
      `/api/failures/${FAILURE_DISMISS_TARGET}/dismiss`,
      { method: "POST", headers: headersA() },
    );
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as Record<string, unknown>;
    expect(firstBody).toMatchObject({
      ok: true,
      id: FAILURE_DISMISS_TARGET,
      status: "dismissed",
    });

    const readBack = await app.request(
      `/api/failures/${FAILURE_DISMISS_TARGET}`,
      { headers: headersA() },
    );
    expect(readBack.status).toBe(200);
    expect((await readBack.json()) as Record<string, unknown>).toMatchObject({
      status: "dismissed",
    });

    const second = await app.request(
      `/api/failures/${FAILURE_DISMISS_TARGET}/dismiss`,
      { method: "POST", headers: headersA() },
    );
    expect(second.status).toBe(200);
    expect((await second.json()) as Record<string, unknown>).toMatchObject({
      status: "dismissed",
    });

    const state = await tenantScope(applicationPool!, tenantA).run(
      async (client) => {
        const failure = await client.query(
          "SELECT status FROM failures WHERE id = $1",
          [FAILURE_DISMISS_TARGET],
        );
        const audits = await client.query(
          `SELECT count(*)::int AS count
           FROM audit_events
           WHERE action = 'status_transition'
             AND payload->>'failure_id' = $1
             AND payload->>'to' = 'dismissed'`,
          [FAILURE_DISMISS_TARGET],
        );
        return {
          status: String(failure.rows[0]?.status ?? ""),
          count: Number(audits.rows[0]?.count ?? -1),
        };
      },
    );
    expect(state).toEqual({ status: "dismissed", count: 1 });
  });

  it("guards transitions by edge ownership and leaves rejected rows unchanged", async () => {
    const rejected = await app.request(
      `/api/failures/${FAILURE_VERIFIED}/transition`,
      {
        method: "POST",
        headers: { ...headersA(), "content-type": "application/json" },
        body: JSON.stringify({ status: "diagnosing" }),
      },
    );
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toEqual({
      error: "invalid_transition",
      from: "verified",
      to: "diagnosing",
    });

    const patchAlias = await app.request(`/api/failures/${FAILURE_VERIFIED}`, {
      method: "PATCH",
      headers: { ...headersA(), "content-type": "application/json" },
      body: JSON.stringify({ to: "diagnosing" }),
    });
    expect(patchAlias.status).toBe(409);

    const wrongStage = await app.request(
      `/api/failures/${FAILURE_NEW}/transition`,
      {
        method: "POST",
        headers: { ...headersA(), "content-type": "application/json" },
        body: JSON.stringify({ status: "diagnosing", stage: "diagnosis" }),
      },
    );
    expect(wrongStage.status).toBe(409);
    expect(await wrongStage.json()).toEqual({
      error: "stage_not_owner",
      from: "new",
      to: "diagnosing",
    });

    const allowed = await app.request(
      `/api/failures/${FAILURE_TRANSITION_TARGET}/transition`,
      {
        method: "POST",
        headers: { ...headersA(), "content-type": "application/json" },
        body: JSON.stringify({ status: "diagnosing", stage: "capture" }),
      },
    );
    expect(allowed.status).toBe(200);
    expect((await allowed.json()) as Record<string, unknown>).toMatchObject({
      ok: true,
      id: FAILURE_TRANSITION_TARGET,
      status: "diagnosing",
    });

    const states = await tenantScope(applicationPool!, tenantA).run(
      async (client) => {
        const rows = await client.query(
          "SELECT id, status FROM failures WHERE id = ANY($1::uuid[])",
          [[FAILURE_VERIFIED, FAILURE_NEW, FAILURE_TRANSITION_TARGET]],
        );
        const byId = new Map(
          rows.rows.map((row) => [String(row.id), String(row.status)]),
        );
        const audits = await client.query(
          `SELECT count(*)::int AS count
           FROM audit_events
           WHERE action = 'status_transition'
             AND payload->>'failure_id' = $1
             AND payload->>'stage' = 'capture'`,
          [FAILURE_TRANSITION_TARGET],
        );
        return {
          verified: byId.get(FAILURE_VERIFIED),
          newStatus: byId.get(FAILURE_NEW),
          transitioned: byId.get(FAILURE_TRANSITION_TARGET),
          auditCount: Number(audits.rows[0]?.count ?? -1),
        };
      },
    );
    expect(states).toEqual({
      verified: "verified",
      newStatus: "new",
      transitioned: "diagnosing",
      auditCount: 1,
    });
  });
});
