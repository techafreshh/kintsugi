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
import { createReplayRepository } from "../apps/server/src/db/replay-repository.js";
import { createFailuresRepository } from "../apps/server/src/db/repositories/failures.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import { createFailureService } from "../apps/server/src/failures/index.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";
import {
  createReplayService,
  REPLAY_ASSERTION_TYPES,
  type ReplayEnqueuer,
  type ReplayJob,
} from "../apps/server/src/replay/index.js";

/**
 * Replay live contract (issue #97): migration 0012 columns, real repository
 * persistence of queued/passed/failed/error reports, tenant-prefixed log
 * artifacts, approval-gated retry, HTTP 202/reads, failure-detail replay
 * serialization, and RLS tenant isolation.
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

const FAILURE_A = "44444444-4444-4444-8444-444444444471";
const FAILURE_B = "44444444-4444-4444-8444-444444444472";
const PATCH_READY = "99999999-9999-4999-8999-999999999971";
const PATCH_NOT_READY = "99999999-9999-4999-8999-999999999972";
const PATCH_APPROVED = "99999999-9999-4999-8999-999999999973";
const PATCH_TENANT_B = "99999999-9999-4999-8999-999999999974";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa71";
const USER_B = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa72";
const TOKEN_A = "replay-live-session-a";
const TOKEN_B = "replay-live-session-b";
const NOW = "2026-03-03T10:00:00.000Z";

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

class RecordingEnqueuer implements ReplayEnqueuer {
  readonly jobs: ReplayJob[] = [];

  async enqueue(job: ReplayJob): Promise<unknown> {
    this.jobs.push(job);
    return job.replayId;
  }
}

describeLive("replay reports against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_replay_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let artifactsRoot = "";
  let artifacts: ArtifactStore;
  let enqueuer: RecordingEnqueuer;
  let app: ReturnType<typeof createApp>;
  let tenantA = "";
  let tenantB = "";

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
        [userId, tenantId, email, "Replay Live"],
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

  async function seedFailure(
    tenantId: string,
    failureId: string,
    status: string,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, workflow_id, execution_id, status, payload,
           error_message, patch_refusal_reason, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, NULL, $8::timestamptz, $8::timestamptz)`,
        [
          failureId,
          tenantId,
          `wf-${failureId.slice(-4)}`,
          `exec-${failureId.slice(-4)}`,
          status,
          JSON.stringify({ node: "Map", statusCode: 422 }),
          "replay live fixture",
          "2026-03-03T09:00:00.000Z",
        ],
      );
    });
  }

  async function seedPatch(
    tenantId: string,
    patchId: string,
    failureId: string,
    status: string,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO patches (
           id, tenant_id, failure_id, status, risk_level, patch,
           created_at, updated_at
         ) VALUES ($1, $2, $3, $4, 'low', $5::jsonb, $6::timestamptz, $6::timestamptz)`,
        [
          patchId,
          tenantId,
          failureId,
          status,
          JSON.stringify({ ops: [], patched_workflow: { nodes: [] } }),
          "2026-03-03T09:10:00.000Z",
        ],
      );
    });
  }

  async function replayRow(
    replayId: string,
  ): Promise<Record<string, unknown> | undefined> {
    const result = await adminPool!.query(
      `SELECT id, tenant_id, failure_id, patch_id, status, runner_type,
              assertions, outcome, mocked_calls, violations, logs_object_key,
              duration_ms, started_at, completed_at, result
       FROM replays WHERE id = $1`,
      [replayId],
    );
    return result.rows[0];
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
      name: "Replay Tenant A",
      slug: `replay-a-${suffix}`,
    });
    const createdB = await createTenant(admin, {
      name: "Replay Tenant B",
      slug: `replay-b-${suffix}`,
    });
    tenantA = createdA.id;
    tenantB = createdB.id;

    await createTenantSession(tenantA, USER_A, `replay-a-${suffix}@example.test`, TOKEN_A);
    await createTenantSession(tenantB, USER_B, `replay-b-${suffix}@example.test`, TOKEN_B);

    artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-replay-live-"));
    artifacts = new ArtifactStore({ root: artifactsRoot });

    await seedFailure(tenantA, FAILURE_A, "patched");
    await seedFailure(tenantB, FAILURE_B, "patched");
    await seedPatch(tenantA, PATCH_READY, FAILURE_A, "patch_ready");
    await seedPatch(tenantA, PATCH_NOT_READY, FAILURE_A, "proposed");
    await seedPatch(tenantA, PATCH_APPROVED, FAILURE_A, "patch_ready");
    await seedPatch(tenantB, PATCH_TENANT_B, FAILURE_B, "patch_ready");
    await tenantScope(applicationPool, tenantA).run(async (scoped) => {
      await scoped.query(
        `INSERT INTO approvals (tenant_id, failure_id, patch_id, status)
         VALUES ($1, $2, $3, 'approved')`,
        [tenantA, FAILURE_A, PATCH_APPROVED],
      );
    });

    enqueuer = new RecordingEnqueuer();
    const repository = createReplayRepository(applicationPool);
    const replayService = createReplayService({
      repository,
      artifacts: {
        store: (input) => artifacts.store(input),
      },
      enqueue: enqueuer,
      now: () => NOW,
    });
    app = createApp({
      auth: createAuthService({
        repository: createAuthRepository(applicationPool),
      }),
      artifacts,
      instances: instancesStub,
      capture: captureStub,
      failures: createFailureService({
        repository: createFailuresRepository(applicationPool),
      }),
      replay: replayService,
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

  async function queueReplay(
    patchId: string,
    body?: Record<string, unknown>,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await app.request(`/api/patches/${patchId}/replay`, {
      method: "POST",
      headers:
        body === undefined
          ? headersA()
          : { ...headersA(), "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    };
  }

  it("queues patch_ready replays with 202, enforces auth/status/approval, and isolates tenants", async () => {
    const unauthorized = await app.request(`/api/patches/${PATCH_READY}/replay`, {
      method: "POST",
    });
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toEqual({ error: "unauthorized" });

    const queued = await queueReplay(PATCH_READY);
    expect(queued.status).toBe(202);
    expect(queued.body).toMatchObject({
      ok: true,
      status: "queued",
      outcome: null,
      runner_type: "runner",
      mocked_calls: 0,
      violations: 0,
      logs_object_key: null,
      duration_ms: 0,
      started_at: NOW,
      replay_id: expect.any(String),
    });
    expect(
      (queued.body.assertions as Array<Record<string, unknown>>).map((a) => a.name),
    ).toEqual([...REPLAY_ASSERTION_TYPES]);
    const replayId = String(queued.body.replay_id);
    const row = await replayRow(replayId);
    expect(row).toMatchObject({
      tenant_id: tenantA,
      failure_id: FAILURE_A,
      patch_id: PATCH_READY,
      status: "queued",
      runner_type: "runner",
      outcome: null,
      mocked_calls: 0,
      violations: 0,
      logs_object_key: null,
      duration_ms: 0,
    });
    expect(row?.started_at).toBeInstanceOf(Date);
    expect(enqueuer.jobs.some((job) => job.replayId === replayId)).toBe(true);

    const notReady = await queueReplay(PATCH_NOT_READY);
    expect(notReady.status).toBe(409);
    expect(notReady.body).toMatchObject({
      error: "invalid_status",
      status: "proposed",
    });

    const crossTenant = await queueReplay(PATCH_TENANT_B);
    expect(crossTenant.status).toBe(404);

    const gate = await queueReplay(PATCH_READY, { strategy: "retry" });
    expect(gate.status).toBe(409);
    expect(gate.body).toEqual({ error: "approval_required" });

    const approved = await queueReplay(PATCH_APPROVED, { strategy: "retry" });
    expect(approved.status).toBe(202);
    expect(approved.body.runner_type).toBe("retry");
    const approvedRow = await replayRow(String(approved.body.replay_id));
    expect(approvedRow?.runner_type).toBe("retry");
  });

  it("persists passed, failed, and error reports with logs artifacts and reads them with RLS", async () => {
    const queued = await queueReplay(PATCH_READY);
    expect(queued.status).toBe(202);
    const replayId = String(queued.body.replay_id);

    const service = createReplayService({
      repository: createReplayRepository(applicationPool!),
      artifacts: {
        store: (input) => artifacts.store(input),
      },
      now: () => NOW,
    });

    const liveAssertionSecret = "live-assertion-secret";
    const livePayloadSecrets = [
      "live-backend-secret",
      "live-node-secret",
      "live-node-note-secret",
      "live-cleanup-secret",
      "live-caps-secret",
    ];
    const passed = await service.persistResult({
      tenantId: tenantA,
      replayId,
      assertions: REPLAY_ASSERTION_TYPES.map((name) => ({
        name,
        passed: true,
        ...(name === "output_shape"
          ? {
              expected: `token=${liveAssertionSecret}-expected`,
              actual: `token=${liveAssertionSecret}-actual`,
              message: `token=${liveAssertionSecret}-message`,
              extra: { note: `password=${liveAssertionSecret}-extra` },
            }
          : {}),
      })),
      mocked_calls: 3,
      violations: 0,
      duration_ms: 150,
      started_at: "2026-03-03T09:59:00.000Z",
      logs: { token: "live-secret-token", output: "ok" },
      backend: "password=live-backend-secret",
      nodeResults: {
        node: "Set",
        token: "live-node-secret",
        note: "token=live-node-note-secret",
      },
      cleanup: { note: "password=live-cleanup-secret" },
      caps: { note: "token=live-caps-secret" },
    });
    expect(passed.status).toBe("persisted");
    if (passed.status !== "persisted") throw new Error("expected persisted");
    expect(passed.replay.outcome).toBe("passed");
    const logsKey = passed.replay.logsObjectKey;
    expect(logsKey).toBe(`tenant/${tenantA}/replay-${replayId}`);

    const row = await replayRow(replayId);
    expect(row).toMatchObject({
      status: "passed",
      outcome: "passed",
      mocked_calls: 3,
      violations: 0,
      logs_object_key: logsKey,
      duration_ms: 150,
    });
    expect(row?.started_at).toBeInstanceOf(Date);
    expect(row?.completed_at).toBeInstanceOf(Date);
    expect(row?.assertions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "failing_node_succeeds", passed: true }),
      ]),
    );
    expect(JSON.stringify(row?.assertions)).not.toContain(liveAssertionSecret);
    expect(JSON.stringify(row?.result)).not.toContain(liveAssertionSecret);
    const rowText = JSON.stringify(row);
    for (const secret of [
      ...livePayloadSecrets,
      "live-secret-token",
      liveAssertionSecret,
    ]) {
      expect(rowText).not.toContain(secret);
    }
    expect(JSON.stringify(row?.result)).toContain("[REDACTED]");

    const artifactBytes = artifacts.read(tenantA, `replay-${replayId}`);
    expect(artifactBytes).not.toBeNull();
    const artifactText = artifactBytes!.toString("utf8");
    const logDocument = JSON.parse(artifactText) as Record<string, unknown>;
    expect(logDocument).toMatchObject({
      replay_id: replayId,
      outcome: "passed",
      mocked_calls: 3,
      duration_ms: 150,
    });
    for (const secret of [
      ...livePayloadSecrets,
      "live-secret-token",
      liveAssertionSecret,
    ]) {
      expect(artifactText).not.toContain(secret);
    }
    expect(artifactText).toContain("[REDACTED]");
    expect(artifacts.exists(tenantB, `replay-${replayId}`)).toBe(false);

    const artifactResponse = await app.request(
      `/api/artifacts/replay-${replayId}`,
      { headers: headersA() },
    );
    expect(artifactResponse.status).toBe(200);
    expect(await artifactResponse.text()).not.toContain("live-secret-token");

    const read = await app.request(`/api/replays/${replayId}`, {
      headers: headersA(),
    });
    expect(read.status).toBe(200);
    const readText = await read.text();
    for (const secret of [
      ...livePayloadSecrets,
      "live-secret-token",
      liveAssertionSecret,
    ]) {
      expect(readText).not.toContain(secret);
    }
    expect(readText).toContain("[REDACTED]");
    const readBody = JSON.parse(readText) as Record<string, unknown>;
    expect(readBody).toMatchObject({
      id: replayId,
      outcome: "passed",
      logs_object_key: logsKey,
      mocked_calls: 3,
      duration_ms: 150,
      started_at: "2026-03-03T09:59:00.000Z",
    });
    expect((readBody.report as Record<string, unknown>).mocked_calls).toBe(3);

    const latest = await app.request(`/api/patches/${PATCH_READY}/replay`, {
      headers: headersA(),
    });
    expect(latest.status).toBe(200);
    expect(await latest.json()).toMatchObject({
      id: replayId,
      outcome: "passed",
      mocked_calls: 3,
      duration_ms: 150,
    });

    const list = await app.request(`/api/patches/${PATCH_READY}/replays`, {
      headers: headersA(),
    });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { replays: Array<Record<string, unknown>> };
    expect(listBody.replays.some((entry) => entry.id === replayId)).toBe(true);

    const detail = await app.request(`/api/failures/${FAILURE_A}`, {
      headers: headersA(),
    });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as {
      replays: Array<Record<string, unknown>>;
    };
    expect(
      detailBody.replays.find((entry) => entry.id === replayId),
    ).toMatchObject({
      outcome: "passed",
      assertions: expect.arrayContaining([
        expect.objectContaining({ name: "failing_node_succeeds", passed: true }),
      ]),
      mocked_calls: 3,
      duration_ms: 150,
      started_at: "2026-03-03T09:59:00.000Z",
      logs_object_key: logsKey,
    });

    const crossTenantRead = await app.request(`/api/replays/${replayId}`, {
      headers: headersB(),
    });
    expect(crossTenantRead.status).toBe(404);
    const repositoryB = createReplayRepository(applicationPool!);
    expect(await repositoryB.findReplay(tenantB, replayId)).toBeNull();
    expect(await repositoryB.listReplaysForPatch(tenantB, PATCH_READY)).toEqual([]);
    const crossTenantWrite = await tenantScope(applicationPool!, tenantB).run(
      async (client) =>
        client.query(`DELETE FROM replays WHERE id = $1 RETURNING id`, [replayId]),
    );
    expect(crossTenantWrite.rows).toEqual([]);

    const failedQueued = await queueReplay(PATCH_READY);
    expect(failedQueued.status).toBe(202);
    const failedId = String(failedQueued.body.replay_id);
    const failed = await service.persistResult({
      tenantId: tenantA,
      replayId: failedId,
      assertions: [
        { name: "zero_live_outbound_calls", passed: false },
        { name: "timeout", passed: true },
      ],
      mocked_calls: 1,
    });
    expect(failed.status).toBe("persisted");
    if (failed.status !== "persisted") throw new Error("expected persisted");
    expect(failed.replay.outcome).toBe("failed");
    const failedRow = await replayRow(failedId);
    expect(failedRow?.outcome).toBe("failed");
    expect(
      (failedRow?.assertions as Array<Record<string, unknown>>).map((a) => a.name),
    ).toContain("zero_live_outbound_calls");
    expect(String(failedRow?.logs_object_key)).toBe(
      `tenant/${tenantA}/replay-${failedId}`,
    );
    const failedRead = await app.request(`/api/replays/${failedId}`, {
      headers: headersA(),
    });
    const failedBody = (await failedRead.json()) as Record<string, unknown>;
    expect(failedBody.outcome).toBe("failed");
    expect(
      (failedBody.assertions as Array<Record<string, unknown>>).map((a) => a.name),
    ).toContain("zero_live_outbound_calls");

    const erroredQueued = await queueReplay(PATCH_APPROVED);
    expect(erroredQueued.status).toBe(202);
    const erroredId = String(erroredQueued.body.replay_id);
    const run = await service.run({
      tenantId: tenantA,
      replayId: erroredId,
      patchId: PATCH_APPROVED,
      failureId: FAILURE_A,
      runnerType: "runner",
    });
    expect(run.status).toBe("persisted");
    if (run.status !== "persisted") throw new Error("expected persisted");
    expect(run.replay.outcome).toBe("error");
    const errorRow = await replayRow(erroredId);
    expect(errorRow?.outcome).toBe("error");
    expect(String(errorRow?.logs_object_key)).toBe(
      `tenant/${tenantA}/replay-${erroredId}`,
    );

    const secretErrorQueued = await queueReplay(PATCH_APPROVED);
    expect(secretErrorQueued.status).toBe(202);
    const secretErrorId = String(secretErrorQueued.body.replay_id);
    const secretError = "live-error-secret";
    const secretErrorPersisted = await service.persistResult({
      tenantId: tenantA,
      replayId: secretErrorId,
      error: `runner failed with token=${secretError}`,
      assertions: [{ name: "timeout", passed: true }],
    });
    expect(secretErrorPersisted.status).toBe("persisted");
    const secretErrorRow = await replayRow(secretErrorId);
    expect(secretErrorRow?.outcome).toBe("error");
    expect(JSON.stringify(secretErrorRow?.assertions)).not.toContain(secretError);
    expect(JSON.stringify(secretErrorRow?.result)).not.toContain(secretError);
    const secretErrorRead = await app.request(
      `/api/replays/${secretErrorId}`,
      { headers: headersA() },
    );
    expect(secretErrorRead.status).toBe(200);
    const secretErrorText = await secretErrorRead.text();
    expect(secretErrorText).not.toContain(secretError);
    expect(secretErrorText).toContain("[REDACTED]");

    const secretQueued = await queueReplay(PATCH_READY, {
      assertions: [
        {
          name: "timeout",
          passed: true,
          expected: "token=live-queued-expected-secret",
          message: "token=live-queued-message-secret",
          extra: { note: "password=live-queued-extra-secret" },
        },
      ],
    });
    expect(secretQueued.status).toBe(202);
    const secretQueuedId = String(secretQueued.body.replay_id);
    const secretQueuedRow = await replayRow(secretQueuedId);
    const secretQueuedRowText = JSON.stringify(secretQueuedRow);
    for (const secret of [
      "live-queued-expected-secret",
      "live-queued-message-secret",
      "live-queued-extra-secret",
    ]) {
      expect(secretQueuedRowText).not.toContain(secret);
    }
    expect(secretQueuedRowText).toContain("[REDACTED]");
    const secretQueuedRead = await app.request(
      `/api/replays/${secretQueuedId}`,
      { headers: headersA() },
    );
    expect(secretQueuedRead.status).toBe(200);
    const secretQueuedText = await secretQueuedRead.text();
    expect(secretQueuedText).not.toContain("live-queued");
    expect(secretQueuedText).toContain("[REDACTED]");
  });
});
