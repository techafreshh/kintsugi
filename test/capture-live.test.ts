import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import { createAuditService } from "../apps/server/src/audit/service.js";
import { createAuthService } from "../apps/server/src/auth/service.js";
import {
  createCaptureEnqueuer,
  createTestFailureService,
  createWebhookCaptureService,
  TEST_FAILURE_WORKFLOW_ID,
} from "../apps/server/src/capture/index.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { createAuditRepository } from "../apps/server/src/db/audit-repository.js";
import { createAuthRepository } from "../apps/server/src/db/auth-repository.js";
import { createCaptureRepository } from "../apps/server/src/db/capture-repository.js";
import { createInstanceRepository } from "../apps/server/src/db/instance-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import { createInstanceService } from "../apps/server/src/instances/service.js";
import {
  CAPTURE_QUEUE,
  createJobQueue,
  loadQueueSettings,
  type JobQueue,
} from "../apps/server/src/queue/index.js";
import { loadEncryptionConfig } from "../apps/server/src/security/crypto.js";

/**
 * Error-hook capture contract (issue #90): static migration assertions plus a
 * live Postgres suite proving tenant-scoped failure persistence, the raw
 * artifact under `tenant/<tenant_id>/`, one durable capture job, and
 * idempotent duplicates on `(instance_id, execution_id)`.
 */

const migrationSql = readFileSync(
  "apps/server/migrations/0006_capture.sql",
  "utf8",
);

describe("capture migration contract", () => {
  it("adds execution_id and artifact_key plus the partial unique index", () => {
    expect(migrationSql).toMatch(
      /ALTER TABLE failures ADD COLUMN IF NOT EXISTS execution_id text;/i,
    );
    expect(migrationSql).toMatch(
      /ALTER TABLE failures ADD COLUMN IF NOT EXISTS artifact_key text;/i,
    );
    expect(migrationSql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS failures_instance_execution_uidx\s+ON failures \(instance_id, execution_id\)\s+WHERE instance_id IS NOT NULL AND execution_id IS NOT NULL;/i,
    );
    expect(migrationSql).not.toMatch(/CREATE TABLE/i);
  });
});

const API_KEY = ["live", "-capture-", "api-key"].join("");
const ENCRYPTION_HEX = "b".repeat(64);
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

describeLive("capture hook against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_capture_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let queue: JobQueue | undefined;
  let artifactsRoot = "";
  let app: ReturnType<typeof createApp>;
  let tenantId = "";
  let instanceId = "";
  let webhookToken = "";
  let webhookSecret = "";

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
    const tenant = await createTenant(admin, {
      name: "Capture Live Tenant",
      slug: `capture-live-${suffix}`,
    });
    tenantId = tenant.id;

    artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-capture-live-"));
    const artifacts = new ArtifactStore({ root: artifactsRoot });
    const instances = createInstanceService({
      repository: createInstanceRepository(applicationPool),
      encryption: loadEncryptionConfig({
        KINTSUGI_ENCRYPTION_KEY: ENCRYPTION_HEX,
        KINTSUGI_ENCRYPTION_KEY_ID: "capture-live-kid",
      }),
      probe: async () => ({
        ok: true,
        deploymentType: "self_hosted",
        scopes: ["workflow:read"],
        httpStatus: 200,
      }),
    });
    const created = await instances.create({
      tenantId,
      label: "Capture Live Instance",
      baseUrl: "https://n8n.capture.test",
      apiKey: API_KEY,
    });
    instanceId = created.instance.id;
    webhookToken = created.webhookToken;
    webhookSecret = created.webhookSecret;

    queue = createJobQueue({
      databaseUrl: testUrl.toString(),
      settings: loadQueueSettings({
        QUEUE_RETRY_LIMIT: "0",
        QUEUE_RETRY_DELAY_SECONDS: "0",
        QUEUE_RETRY_BACKOFF: "false",
      }),
    });
    await queue.start({ attempts: 5 });

    const capture = createWebhookCaptureService({
      authenticateHook: (input) => instances.authenticateHook(input),
      repository: createCaptureRepository(applicationPool),
      artifacts,
      enqueue: createCaptureEnqueuer(queue),
    });
    const auth = createAuthService({
      repository: createAuthRepository(applicationPool),
    });
    app = createApp({ auth, instances, artifacts, capture });
  }, 60_000);

  afterAll(async () => {
    if (queue !== undefined) {
      await queue.stop().catch(() => undefined);
    }
    if (applicationPool !== undefined) {
      await applicationPool.end().catch(() => undefined);
    }
    if (adminPool !== undefined) {
      await adminPool.end().catch(() => undefined);
    }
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

  function postHook(body: string): Promise<Response> {
    return Promise.resolve(
      app.request(`/hooks/${webhookToken}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-kintsugi-secret": webhookSecret,
        },
        body,
      }),
    );
  }

  async function countRows(sql: string, params: unknown[] = []): Promise<number> {
    const result = await adminPool!.query(sql, params);
    return Number(result.rows[0]?.count ?? 0);
  }

  it("persists one failure, raw tenant artifact, and durable capture job across duplicates", async () => {
    const rawBody = JSON.stringify({
      execution_id: "live-exec-1",
      workflow: { id: "wf-live" },
      execution: { error: { message: "boom" } },
    });

    const first = await postHook(rawBody);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as Record<string, unknown>;
    expect(firstBody).toMatchObject({ ok: true, created: true });
    const failureId = String(firstBody.failure_id);
    expect(failureId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    const artifactKey = `tenant/${tenantId}/${failureId}`;

    const row = await tenantScope(applicationPool!, tenantId).run(
      async (client) => {
        const result = await client.query(
          `SELECT id, tenant_id, instance_id, execution_id, artifact_key,
                  status, payload, error_message
           FROM failures
           WHERE id = $1`,
          [failureId],
        );
        return result.rows[0] ?? null;
      },
    );
    expect(row).not.toBeNull();
    expect(row).toMatchObject({
      id: failureId,
      tenant_id: tenantId,
      instance_id: instanceId,
      execution_id: "live-exec-1",
      artifact_key: artifactKey,
      status: "new",
      error_message: "boom",
    });
    expect(row?.payload).toMatchObject({
      execution_id: "live-exec-1",
      workflow: { id: "wf-live" },
    });

    const artifactPath = join(artifactsRoot, "tenant", tenantId, failureId);
    expect(existsSync(artifactPath)).toBe(true);
    expect(readFileSync(artifactPath, "utf8")).toBe(rawBody);
    expect(new ArtifactStore({ root: artifactsRoot }).list(tenantId)).toHaveLength(
      1,
    );

    const idempotencyKey = `${failureId}:capture:0`;
    const ledger = await adminPool!.query(
      `SELECT queue_name, job_id
       FROM queue_idempotency
       WHERE idempotency_key = $1`,
      [idempotencyKey],
    );
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]?.queue_name).toBe(CAPTURE_QUEUE);
    const jobId = String(ledger.rows[0]?.job_id);

    const jobs = await adminPool!.query(
      `SELECT id, name, data, singleton_key
       FROM pgboss.job
       WHERE id = $1`,
      [jobId],
    );
    expect(jobs.rows).toHaveLength(1);
    expect(jobs.rows[0]).toMatchObject({
      name: CAPTURE_QUEUE,
      singleton_key: idempotencyKey,
    });
    expect(jobs.rows[0]?.data).toMatchObject({
      failureId,
      tenantId,
      instanceId,
      executionId: "live-exec-1",
      artifactId: failureId,
      artifactKey,
      workflowId: "wf-live",
      idempotencyKey,
    });

    const duplicate = await postHook(rawBody);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({
      ok: true,
      failure_id: failureId,
      created: false,
    });

    const auditRows = await tenantScope(applicationPool!, tenantId).run(
      async (client) => {
        const result = await client.query(
          `SELECT actor, action, target, payload
           FROM audit_events
           WHERE action = $1 AND payload->>'failure_id' = $2`,
          ["failure_captured", failureId],
        );
        return result.rows;
      },
    );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      actor: "webhook",
      action: "failure_captured",
      target: failureId,
      payload: {
        failure_id: failureId,
        instance_id: instanceId,
        execution_id: "live-exec-1",
        workflow_id: "wf-live",
        action: "capture_failure",
        event: "failure_captured",
        stage: "capture",
        actor: "webhook",
        source: "webhook",
      },
    });
    expect(JSON.stringify(auditRows[0]?.payload)).not.toContain(webhookSecret);

    const failureCount = await tenantScope(applicationPool!, tenantId).run(
      async (client) => {
        const result = await client.query(
          `SELECT count(*)::int AS count
           FROM failures
           WHERE execution_id = $1`,
          ["live-exec-1"],
        );
        return Number(result.rows[0]?.count ?? 0);
      },
    );
    expect(failureCount).toBe(1);
    expect(new ArtifactStore({ root: artifactsRoot }).list(tenantId)).toHaveLength(
      1,
    );
    expect(
      await countRows(
        "SELECT count(*)::int AS count FROM queue_idempotency WHERE idempotency_key = $1",
        [idempotencyKey],
      ),
    ).toBe(1);
    expect(
      await countRows(
        "SELECT count(*)::int AS count FROM pgboss.job WHERE name = $1",
        [CAPTURE_QUEUE],
      ),
    ).toBe(1);
  }, 30_000);

  it("leaves no failure row or audit event when a test-failure capture is compensated", async () => {
    const store = new ArtifactStore({ root: artifactsRoot });
    let failStore = false;
    let failEnqueue = false;
    const artifacts = {
      store: (input: {
        tenantId: string;
        id: string;
        data: string;
        contentType: string;
      }) => {
        if (failStore) throw new Error("store failed");
        return store.store(input);
      },
      delete: (tenantId: string, id: string) => store.delete(tenantId, id),
    };
    const enqueue = {
      enqueue: async (job: unknown) => {
        if (failEnqueue) throw new Error("enqueue failed");
        return job;
      },
    };
    const auditService = createAuditService({
      repository: createAuditRepository(applicationPool!),
    });
    const service = createTestFailureService({
      resolveInstance: async (tenant, id) =>
        tenant === tenantId && id === instanceId
          ? { id: instanceId, tenantId, status: "active" }
          : null,
      repository: createCaptureRepository(applicationPool!),
      artifacts,
      enqueue,
    });
    const testFailureCount = async (): Promise<number> =>
      tenantScope(applicationPool!, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT count(*)::int AS count
           FROM failures
           WHERE execution_id LIKE $1`,
          ["kintsugi-test-%"],
        );
        return Number(result.rows[0]?.count ?? 0);
      });
    const testFailureAuditCount = async (): Promise<number> =>
      tenantScope(applicationPool!, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT count(*)::int AS count
           FROM audit_events
           WHERE action = $1`,
          ["test_failure_created"],
        );
        return Number(result.rows[0]?.count ?? 0);
      });
    const failuresBefore = await testFailureCount();
    const auditsBefore = await testFailureAuditCount();

    failStore = true;
    await expect(
      service.create(tenantId, instanceId, "user-live"),
    ).rejects.toThrow("store failed");
    expect(await testFailureCount()).toBe(failuresBefore);
    expect(await testFailureAuditCount()).toBe(auditsBefore);
    expect(await auditService.verify(tenantId)).toEqual({ valid: true });

    failStore = false;
    failEnqueue = true;
    await expect(
      service.create(tenantId, instanceId, "user-live"),
    ).rejects.toThrow("enqueue failed");
    expect(await testFailureCount()).toBe(failuresBefore);
    expect(await testFailureAuditCount()).toBe(auditsBefore);
    expect(await auditService.verify(tenantId)).toEqual({ valid: true });

    failEnqueue = false;
    const created = await service.create(tenantId, instanceId, "user-live");
    expect(created.status).toBe("ok");
    if (created.status !== "ok") throw new Error("expected ok result");
    expect(created.created).toBe(true);
    expect(await testFailureCount()).toBe(failuresBefore + 1);
    expect(await testFailureAuditCount()).toBe(auditsBefore + 1);

    const failureRow = await tenantScope(applicationPool!, tenantId).run(
      async (client) => {
        const query = await client.query(
          `SELECT id, execution_id
           FROM failures
           WHERE id = $1`,
          [created.failureId],
        );
        return query.rows[0] ?? null;
      },
    );
    expect(failureRow).not.toBeNull();

    const auditRows = await tenantScope(applicationPool!, tenantId).run(
      async (client) => {
        const query = await client.query(
          `SELECT actor, action, target, payload
           FROM audit_events
           WHERE action = $1 AND payload->>'failure_id' = $2`,
          ["test_failure_created", created.failureId],
        );
        return query.rows;
      },
    );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      actor: "user-live",
      action: "test_failure_created",
      target: created.failureId,
      payload: {
        failure_id: created.failureId,
        instance_id: instanceId,
        execution_id: failureRow?.execution_id,
        workflow_id: TEST_FAILURE_WORKFLOW_ID,
        synthetic: true,
        action: "create_test_failure",
        event: "test_failure_created",
        stage: "capture",
        actor: "user-live",
      },
    });
    expect(await auditService.verify(tenantId)).toEqual({ valid: true });
  }, 30_000);
});
