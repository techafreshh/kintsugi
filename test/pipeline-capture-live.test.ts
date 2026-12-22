import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import { createAuthService } from "../apps/server/src/auth/service.js";
import { generateSessionToken, hashSessionToken } from "../apps/server/src/auth/session.js";
import {
  createCaptureEnqueuer,
  createWebhookCaptureService,
} from "../apps/server/src/capture/index.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { createAuthRepository } from "../apps/server/src/db/auth-repository.js";
import { createCaptureRepository } from "../apps/server/src/db/capture-repository.js";
import { createInstanceRepository } from "../apps/server/src/db/instance-repository.js";
import { createFailuresRepository } from "../apps/server/src/db/repositories/failures.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import { createFailureService } from "../apps/server/src/failures/index.js";
import { createInstanceService } from "../apps/server/src/instances/service.js";
import { createInstanceN8nClient } from "../apps/server/src/n8n/index.js";
import {
  createCaptureService,
  type CaptureClientResolver,
} from "../apps/server/src/pipeline/capture.js";
import {
  CAPTURE_QUEUE,
  createJobQueue,
  loadQueueSettings,
  type JobQueue,
} from "../apps/server/src/queue/index.js";
import { loadEncryptionConfig } from "../apps/server/src/security/crypto.js";
import { createCaptureJobHandler } from "../apps/server/src/worker/handlers/capture.js";
import type { MetadataJob } from "../apps/server/src/worker/handlers/types.js";
import { startWorker, type WorkerHandle } from "../apps/server/src/worker/main.js";

/**
 * Capture pipeline live contract (issues #92/#207): hook → queued capture job
 * → n8n execution/workflow fetch → redacted artifacts + node timeline →
 * failure status `diagnosing`, with duplicate delivery side effects kept single.
 * The foreground worker chains capture → diagnosis → patch planning, so
 * terminal `diagnosed` fixtures must account for refused patch planning while
 * non-refused conclusive diagnoses advance to `patched`.
 */

const GITHUB_TOKEN = ["gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4"].join("");
const API_KEY = ["live", "-pipeline-", "api-key"].join("");
const ENCRYPTION_HEX = "c".repeat(64);
const ENCRYPTION_KEY_ID = "pipeline-live-kid";
const baseDatabaseUrl = resolveDatabaseUrl(process.env);

interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}

interface StubRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}

interface N8nStub {
  requests: RecordedRequest[];
  baseUrl(): string;
  close(): Promise<void>;
}

function respond(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function executionFixture(executionId: string, workflowId: string): unknown {
  if (executionId === "live-worker-401-exec") {
    return {
      id: executionId,
      workflowId,
      status: "error",
      data: {
        resultData: {
          runData: {
            Map: [
              {
                executionStatus: "error",
                error: { message: "Request failed with status code 401" },
                data: {
                  main: [
                    [
                      {
                        json: {
                          statusCode: 401,
                          body: { error: "Unauthorized" },
                        },
                      },
                    ],
                  ],
                },
              },
            ],
          },
        },
      },
    };
  }
  if (executionId === "live-worker-429-exec") {
    return {
      id: executionId,
      workflowId,
      status: "error",
      data: {
        resultData: {
          runData: {
            "HTTP Request": [
              {
                executionStatus: "error",
                error: { message: "Request failed with status code 429" },
                data: {
                  main: [
                    [
                      {
                        json: {
                          statusCode: 429,
                          message: "Too Many Requests",
                        },
                      },
                    ],
                  ],
                },
              },
            ],
          },
        },
      },
    };
  }
  return {
    id: executionId,
    workflowId,
    status: "error",
    data: {
      resultData: {
        runData: {
          "HTTP Request": [
            {
              executionStatus: "error",
              error: { message: `fetch failed ${GITHUB_TOKEN}` },
              data: {
                main: [[{ json: { id: 1 } }, { json: { id: 2 } }]],
              },
            },
          ],
        },
      },
    },
    credentials: { n8nApi: { id: "execution-cred" } },
  };
}

function workflowFixture(workflowId: string): unknown {
  if (workflowId === "wf-live-worker-401") {
    return {
      id: workflowId,
      name: "Live worker 401 workflow",
      nodes: [{ name: "Map", type: "n8n-nodes-base.httpRequest" }],
      connections: {},
    };
  }
  if (workflowId === "wf-live-worker-429") {
    return {
      id: workflowId,
      name: "Live worker 429 workflow",
      nodes: [
        {
          name: "HTTP Request",
          type: "n8n-nodes-base.httpRequest",
          parameters: { url: "https://api.example.test/orders" },
        },
      ],
      connections: {},
    };
  }
  return {
    id: workflowId,
    name: "Live capture workflow",
    nodes: [
      {
        name: "HTTP Request",
        type: "n8n-nodes-base.httpRequest",
        parameters: {
          url: "https://api.example.test",
          credentials: { httpBasicAuth: { id: "node-cred" } },
        },
        credentials: { httpBasicAuth: { id: "node-cred" } },
      },
    ],
    connections: {},
    credentials: { shared: { id: "workflow-cred" } },
  };
}

function startN8nStub(): Promise<N8nStub> {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((req, res) => {
    const recorded: StubRequest = {
      method: req.method ?? "",
      url: req.url ?? "",
      headers: req.headers,
    };
    requests.push(recorded);
    if (recorded.method !== "GET") {
      respond(res, 404, { message: "unexpected method" });
      return;
    }
    const executionMatch = /^\/api\/v1\/executions\/([^/?]+)\?includeData=true$/.exec(
      recorded.url,
    );
    if (executionMatch !== null) {
      const id = decodeURIComponent(executionMatch[1] ?? "");
      const workflowId =
        id === "live-worker-401-exec"
          ? "wf-live-worker-401"
          : id === "live-worker-429-exec"
            ? "wf-live-worker-429"
            : id === "live-worker-exec"
              ? "wf-live-worker"
              : "wf-live";
      respond(res, 200, executionFixture(id, workflowId));
      return;
    }
    const workflowMatch = /^\/api\/v1\/workflows\/([^/?]+)$/.exec(recorded.url);
    if (workflowMatch !== null) {
      const id = decodeURIComponent(workflowMatch[1] ?? "");
      respond(res, 200, workflowFixture(id));
      return;
    }
    respond(res, 404, { message: "stub: unknown route" });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({
        requests,
        baseUrl: () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        close: () =>
          new Promise((resolveClose) => {
            server.closeIdleConnections();
            server.closeAllConnections();
            server.close(() => resolveClose());
          }),
      });
    });
  });
}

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(
  probe: () => Promise<T | null | undefined>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  for (;;) {
    try {
      const value = await probe();
      if (value !== null && value !== undefined) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      if (lastError instanceof Error) throw lastError;
      throw new Error("timed out waiting for capture condition");
    }
    await sleep(100);
  }
}

const liveDatabaseAvailable = await databaseReachable(baseDatabaseUrl);
const describeLive = liveDatabaseAvailable ? describe : describe.skip;

describeLive("capture pipeline against live Postgres and fake n8n", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_pipeline_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let testUrlText = "";
  let queue: JobQueue | undefined;
  let stub: N8nStub | undefined;
  let artifactsRoot = "";
  let app: ReturnType<typeof createApp>;
  let tenantId = "";
  let instanceId = "";
  let webhookToken = "";
  let webhookSecret = "";
  let sessionToken = "";
  const encryption = loadEncryptionConfig({
    KINTSUGI_ENCRYPTION_KEY: ENCRYPTION_HEX,
    KINTSUGI_ENCRYPTION_KEY_ID: ENCRYPTION_KEY_ID,
  });

  beforeAll(async () => {
    baseAdminPool = createAdminPool(baseDatabaseUrl, { max: 1 });
    await baseAdminPool.query(`CREATE DATABASE ${databaseName}`);

    const testUrl = new URL(baseDatabaseUrl);
    testUrl.pathname = `/${databaseName}`;
    testUrlText = testUrl.toString();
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
    const tenant = await createTenant(admin, {
      name: "Pipeline Live Tenant",
      slug: `pipeline-live-${suffix}`,
    });
    tenantId = tenant.id;
    sessionToken = generateSessionToken();
    await tenantScope(applicationPool, tenantId).run(async (scoped) => {
      const user = await scoped.query(
        `INSERT INTO users (tenant_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, 'owner', NULL)
         RETURNING id`,
        [tenantId, `pipeline-${suffix}@example.test`, "Pipeline Test"],
      );
      const userId = String(user.rows[0]?.id ?? "");
      await scoped.query(
        `INSERT INTO sessions (tenant_id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [
          tenantId,
          userId,
          hashSessionToken(sessionToken),
          new Date(Date.now() + 3600_000),
        ],
      );
    });

    artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-pipeline-live-"));
    stub = await startN8nStub();
    const artifacts = new ArtifactStore({ root: artifactsRoot });
    const instanceRepository = createInstanceRepository(applicationPool);
    const instances = createInstanceService({
      repository: instanceRepository,
      encryption,
      probe: async () => ({
        ok: true,
        deploymentType: "self_hosted",
        scopes: ["workflow:read"],
        httpStatus: 200,
      }),
    });
    const created = await instances.create({
      tenantId,
      label: "Pipeline Live Instance",
      baseUrl: stub.baseUrl(),
      apiKey: API_KEY,
    });
    instanceId = created.instance.id;
    webhookToken = created.webhookToken;
    webhookSecret = created.webhookSecret;

    queue = createJobQueue({
      databaseUrl: testUrlText,
      settings: loadQueueSettings({
        QUEUE_RETRY_LIMIT: "0",
        QUEUE_RETRY_DELAY_SECONDS: "0",
        QUEUE_RETRY_BACKOFF: "false",
      }),
    });
    await queue.start({ attempts: 5 });

    const captureRepository = createCaptureRepository(applicationPool);
    const capture = createWebhookCaptureService({
      authenticateHook: (input) => instances.authenticateHook(input),
      repository: captureRepository,
      artifacts,
      enqueue: createCaptureEnqueuer(queue),
    });
    const auth = createAuthService({
      repository: createAuthRepository(applicationPool),
    });
    app = createApp({
      auth,
      artifacts,
      instances,
      capture,
      failures: createFailureService({
        repository: createFailuresRepository(applicationPool),
      }),
    });
  }, 60_000);

  afterAll(async () => {
    if (queue !== undefined) await queue.stop().catch(() => undefined);
    if (stub !== undefined) await stub.close().catch(() => undefined);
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

  async function failureAuditRows(
    failureId: string,
    action?: string,
  ): Promise<Array<Record<string, unknown>>> {
    const result = await adminPool!.query(
      `SELECT action, actor, payload FROM audit_events
       WHERE tenant_id = $1
         AND payload->>'failure_id' = $2
         ${action === undefined ? "" : "AND action = $3"}
       ORDER BY created_at ASC, id ASC`,
      action === undefined
        ? [tenantId, failureId]
        : [tenantId, failureId, action],
    );
    return result.rows;
  }

  async function patchRows(
    failureId: string,
  ): Promise<Array<Record<string, unknown>>> {
    const result = await adminPool!.query(
      `SELECT status, risk_level, patch FROM patches
       WHERE tenant_id = $1 AND failure_id = $2
       ORDER BY created_at ASC, id ASC`,
      [tenantId, failureId],
    );
    return result.rows;
  }

  function foregroundWorkerEnv(): NodeJS.ProcessEnv {
    return {
      DATABASE_URL: testUrlText,
      KINTSUGI_ENCRYPTION_KEY: ENCRYPTION_HEX,
      KINTSUGI_ENCRYPTION_KEY_ID: ENCRYPTION_KEY_ID,
      KINTSUGI_ARTIFACTS_DIR: artifactsRoot,
      QUEUE_RETRY_LIMIT: "0",
      QUEUE_RETRY_DELAY_SECONDS: "0",
      QUEUE_RETRY_BACKOFF: "false",
    };
  }

  function captureResolver(): CaptureClientResolver {
    const instanceRepository = createInstanceRepository(applicationPool!);
    return async ({ tenantId: tenant, instanceId: instance }) => {
      const record = await instanceRepository.findById(tenant, instance);
      if (record === null || record.apiKeyEncrypted === null) return null;
      return createInstanceN8nClient({
        instance: {
          id: record.id,
          tenantId: record.tenantId,
          baseUrl: record.baseUrl,
          apiKeyEncrypted: record.apiKeyEncrypted,
        },
        encryption,
      });
    };
  }

  async function queuedJobData(failureId: string): Promise<Record<string, unknown>> {
    const key = `${failureId}:capture:0`;
    const result = await adminPool!.query(
      `SELECT id, name, data FROM pgboss.job
       WHERE name = $1 AND singleton_key = $2
       LIMIT 1`,
      [CAPTURE_QUEUE, key],
    );
    const row = result.rows[0];
    expect(row).toBeDefined();
    const data = row?.data;
    return typeof data === "string"
      ? (JSON.parse(data) as Record<string, unknown>)
      : ((data ?? {}) as Record<string, unknown>);
  }

  it("captures redacted artifacts, timeline, status, and duplicate-safe transitions", async () => {
    const executionId = "live-exec-pipeline";
    const workflowId = "wf-live";
    const hookBody = JSON.stringify({
      execution_id: executionId,
      workflow: { id: workflowId },
      error_message: `hook failed ${GITHUB_TOKEN}`,
      credentials: { hook: { id: "hook-cred" } },
      execution: { id: executionId, error: { message: `boom ${GITHUB_TOKEN}` } },
    });
    const posted = await postHook(hookBody);
    expect(posted.status).toBe(200);
    const postedBody = (await posted.json()) as Record<string, unknown>;
    expect(postedBody).toMatchObject({ ok: true, created: true });
    const failureId = String(postedBody.failure_id);

    const jobData = await queuedJobData(failureId);
    const job = {
      id: randomUUID(),
      name: CAPTURE_QUEUE,
      data: jobData,
      retryCount: 0,
    } as unknown as MetadataJob;

    const artifacts = new ArtifactStore({ root: artifactsRoot });
    const service = createCaptureService({
      repository: createCaptureRepository(applicationPool!),
      artifacts,
      resolveClient: captureResolver(),
    });
    const handler = createCaptureJobHandler(service);

    await handler([job]);
    const requestsAfterFirst = stub!.requests.length;
    await handler([job]);
    expect(stub!.requests.length).toBe(requestsAfterFirst);

    const authRequests = stub!.requests.filter((request) =>
      request.url.startsWith("/api/v1/"),
    );
    expect(authRequests).toHaveLength(2);
    for (const request of authRequests) {
      expect(request.headers["x-n8n-api-key"]).toBe(API_KEY);
    }
    expect(authRequests.map((request) => request.url).sort()).toEqual(
      [
        `/api/v1/executions/${executionId}?includeData=true`,
        `/api/v1/workflows/${workflowId}`,
      ].sort(),
    );

    const detailResponse = await app.request(`/api/failures/${failureId}`, {
      headers: { cookie: `kintsugi_session=${sessionToken}` },
    });
    expect(detailResponse.status).toBe(200);
    const detail = (await detailResponse.json()) as Record<string, unknown>;
    expect(detail).toMatchObject({
      id: failureId,
      tenant_id: tenantId,
      instance_id: instanceId,
      workflow_id: workflowId,
      execution_id: executionId,
      status: "diagnosing",
      artifact_key: `tenant/${tenantId}/${failureId}`,
      payload_object_key: `tenant/${tenantId}/${failureId}-payload`,
    });
    expect(detail.timeline).toEqual([
      expect.objectContaining({
        name: "HTTP Request",
        type: "n8n-nodes-base.httpRequest",
        status: "error",
        items_out: 2,
      }),
    ]);
    expect(String(detail.error_message ?? "")).not.toContain(GITHUB_TOKEN);
    expect(String(detail.error_message ?? "")).toContain("[REDACTED]");

    const row = await tenantScope(applicationPool!, tenantId).run(async (client) => {
      const result = await client.query(
        `SELECT status, payload_object_key, timeline, capture_completed_at,
                error_message, payload, artifact_key
         FROM failures
         WHERE id = $1`,
        [failureId],
      );
      return result.rows[0] ?? null;
    });
    expect(row).not.toBeNull();
    expect(row).toMatchObject({
      status: "diagnosing",
      payload_object_key: `tenant/${tenantId}/${failureId}-payload`,
      artifact_key: `tenant/${tenantId}/${failureId}`,
    });
    expect(row?.capture_completed_at).not.toBeNull();
    expect(Array.isArray(row?.timeline)).toBe(true);
    expect((row?.timeline as unknown[]).length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(row?.payload)).not.toContain("credentials");
    expect(JSON.stringify(row?.payload)).not.toContain(GITHUB_TOKEN);

    const list = artifacts.list(tenantId);
    const ids = list.map((artifact) => artifact.id).sort();
    expect(ids).toEqual(
      [
        failureId,
        `${failureId}-execution`,
        `${failureId}-payload`,
        `${failureId}-timeline`,
        `${failureId}-workflow`,
      ].sort(),
    );
    expect(ids.filter((id) => id.endsWith("-timeline"))).toHaveLength(1);
    for (const artifact of list) {
      const content = readFileSync(
        join(artifactsRoot, "tenant", tenantId, artifact.id),
        "utf8",
      );
      expect(content).not.toContain('"credentials"');
      expect(content).not.toContain(GITHUB_TOKEN);
      expect(() => JSON.parse(content)).not.toThrow();
    }

    expect(
      await countRows(
        `SELECT count(*)::int AS count
         FROM audit_events
         WHERE tenant_id = $1
           AND action = 'status_transition'
           AND payload->>'failure_id' = $2`,
        [tenantId, failureId],
      ),
    ).toBe(1);
  }, 30_000);

  it("processes a queued capture job through the foreground worker", async () => {
    const executionId = "live-worker-exec";
    const workflowId = "wf-live-worker";
    const hookBody = JSON.stringify({
      execution_id: executionId,
      workflow: { id: workflowId },
      error_message: `worker hook failed ${GITHUB_TOKEN}`,
      execution: { id: executionId, error: { message: "worker boom" } },
    });
    const posted = await postHook(hookBody);
    expect(posted.status).toBe(200);
    const postedBody = (await posted.json()) as Record<string, unknown>;
    const failureId = String(postedBody.failure_id);

    const handle: WorkerHandle = await startWorker(foregroundWorkerEnv(), {
      startAttempts: 5,
    });
    try {
      const status = await waitFor(async () => {
        const result = await adminPool!.query(
          "SELECT status FROM failures WHERE id = $1",
          [failureId],
        );
        const value = result.rows[0]?.status;
        return value === "diagnosing" ? value : null;
      });
      expect(status).toBe("diagnosing");
    } finally {
      await handle.stop().catch(() => undefined);
    }

    const row = await tenantScope(applicationPool!, tenantId).run(async (client) => {
      const result = await client.query(
        `SELECT status, payload_object_key, timeline
         FROM failures
         WHERE id = $1`,
        [failureId],
      );
      return result.rows[0] ?? null;
    });
    expect(row).toMatchObject({
      status: "diagnosing",
      payload_object_key: `tenant/${tenantId}/${failureId}-payload`,
    });
    expect(
      (row?.timeline as Array<Record<string, unknown>> | undefined)?.[0],
    ).toMatchObject({
      name: "HTTP Request",
      type: "n8n-nodes-base.httpRequest",
      status: "error",
      items_out: 2,
    });
    expect(
      await countRows(
        `SELECT count(*)::int AS count
         FROM audit_events
         WHERE tenant_id = $1
           AND action = 'status_transition'
           AND payload->>'failure_id' = $2`,
        [tenantId, failureId],
      ),
    ).toBe(1);
  }, 30_000);

  it("keeps a worker-captured HTTP 401 fixture at diagnosed with credentials patch refusal", async () => {
    const executionId = "live-worker-401-exec";
    const workflowId = "wf-live-worker-401";
    const hookBody = JSON.stringify({
      execution_id: executionId,
      workflow: { id: workflowId },
      error_message: "worker 401 hook failed",
      execution: { id: executionId, error: { message: "worker 401 failed" } },
    });
    const posted = await postHook(hookBody);
    expect(posted.status).toBe(200);
    const postedBody = (await posted.json()) as Record<string, unknown>;
    const failureId = String(postedBody.failure_id);

    const handle: WorkerHandle = await startWorker(foregroundWorkerEnv(), {
      startAttempts: 5,
    });
    try {
      const status = await waitFor(async () => {
        const result = await adminPool!.query(
          "SELECT status FROM failures WHERE id = $1",
          [failureId],
        );
        const value = result.rows[0]?.status;
        return value === "diagnosed" ? value : null;
      });
      expect(status).toBe("diagnosed");
    } finally {
      await handle.stop().catch(() => undefined);
    }

    const detail = await tenantScope(applicationPool!, tenantId).run(async (client) => {
      const failure = await client.query(
        "SELECT status, patch_refusal_reason FROM failures WHERE id = $1",
        [failureId],
      );
      const diagnosis = await client.query(
        `SELECT failure_class, root_cause, confidence, rule_hits, evidence,
                affected_nodes, recommended_fix
         FROM diagnoses
         WHERE failure_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [failureId],
      );
      return {
        status: String(failure.rows[0]?.status ?? ""),
        patchRefusalReason:
          failure.rows[0]?.patch_refusal_reason === null ||
          failure.rows[0]?.patch_refusal_reason === undefined
            ? null
            : String(failure.rows[0]?.patch_refusal_reason),
        diagnosis: diagnosis.rows[0] ?? null,
      };
    });
    expect(detail.status).toBe("diagnosed");
    expect(detail.patchRefusalReason).toBe("credentials");
    expect(detail.diagnosis).toMatchObject({
      failure_class: "credential_or_permission",
      affected_nodes: ["Map"],
      recommended_fix: expect.stringMatching(/credential|token|API key/i),
    });
    expect(detail.diagnosis?.rule_hits).toContain("http_401");
    expect(Array.isArray(detail.diagnosis?.evidence)).toBe(true);
    expect(JSON.stringify(detail.diagnosis?.evidence)).toContain("401");

    const detailResponse = await app.request(`/api/failures/${failureId}`, {
      headers: { cookie: `kintsugi_session=${sessionToken}` },
    });
    expect(detailResponse.status).toBe(200);
    const detailBody = (await detailResponse.json()) as Record<string, unknown>;
    expect(detailBody.diagnosis).toMatchObject({
      failure_class: "credential_or_permission",
      affected_nodes: ["Map"],
      recommended_fix: expect.stringMatching(/credential|token|API key/i),
    });

    expect(await patchRows(failureId)).toHaveLength(0);
    const refusals = await failureAuditRows(failureId, "patch_refused");
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({
      actor: "patch",
      payload: expect.objectContaining({
        failure_id: failureId,
        reason: "credentials",
      }),
    });
    const transitions = await failureAuditRows(failureId, "status_transition");
    expect(
      transitions.map((row) => (row.payload as Record<string, unknown>).stage),
    ).toEqual(["capture", "diagnosis"]);
    expect(
      transitions.filter(
        (row) => (row.payload as Record<string, unknown>).stage === "patch",
      ),
    ).toHaveLength(0);
  }, 30_000);

  it("advances a worker-captured HTTP 429 fixture through patching to patched status", async () => {
    const executionId = "live-worker-429-exec";
    const workflowId = "wf-live-worker-429";
    const hookBody = JSON.stringify({
      execution_id: executionId,
      workflow: { id: workflowId },
      error_message: "Request failed with status code 429",
      execution: {
        id: executionId,
        error: { message: "Request failed with status code 429" },
      },
    });
    const posted = await postHook(hookBody);
    expect(posted.status).toBe(200);
    const postedBody = (await posted.json()) as Record<string, unknown>;
    const failureId = String(postedBody.failure_id);

    const handle: WorkerHandle = await startWorker(foregroundWorkerEnv(), {
      startAttempts: 5,
    });
    try {
      const status = await waitFor(async () => {
        const result = await adminPool!.query(
          "SELECT status FROM failures WHERE id = $1",
          [failureId],
        );
        const value = result.rows[0]?.status;
        return value === "patched" ? value : null;
      });
      expect(status).toBe("patched");
    } finally {
      await handle.stop().catch(() => undefined);
    }

    const detail = await tenantScope(applicationPool!, tenantId).run(async (client) => {
      const failure = await client.query(
        "SELECT status, patch_refusal_reason FROM failures WHERE id = $1",
        [failureId],
      );
      const diagnosis = await client.query(
        `SELECT failure_class, rule_hits, affected_nodes, recommended_fix
         FROM diagnoses
         WHERE failure_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [failureId],
      );
      return {
        status: String(failure.rows[0]?.status ?? ""),
        patchRefusalReason:
          failure.rows[0]?.patch_refusal_reason === null ||
          failure.rows[0]?.patch_refusal_reason === undefined
            ? null
            : String(failure.rows[0]?.patch_refusal_reason),
        diagnosis: diagnosis.rows[0] ?? null,
      };
    });
    expect(detail.status).toBe("patched");
    expect(detail.patchRefusalReason).toBeNull();
    expect(detail.diagnosis).toMatchObject({
      failure_class: "rate_limit",
      affected_nodes: ["HTTP Request"],
      recommended_fix: expect.stringMatching(/retry|backoff/i),
    });
    expect(detail.diagnosis?.rule_hits).toContain("http_429");

    const detailResponse = await app.request(`/api/failures/${failureId}`, {
      headers: { cookie: `kintsugi_session=${sessionToken}` },
    });
    expect(detailResponse.status).toBe(200);
    const detailBody = (await detailResponse.json()) as Record<string, unknown>;
    expect(detailBody.diagnosis).toMatchObject({
      failure_class: "rate_limit",
      affected_nodes: ["HTTP Request"],
      recommended_fix: expect.stringMatching(/retry|backoff/i),
    });

    const patches = await patchRows(failureId);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({
      status: "patch_ready",
      risk_level: "low",
    });
    const patch = patches[0]?.patch as Record<string, unknown> | undefined;
    expect(patch?.ops).toEqual([
      expect.objectContaining({
        op: "set_retry",
        nodeId: "HTTP Request",
        retryOnFail: true,
      }),
    ]);

    const transitions = await failureAuditRows(failureId, "status_transition");
    expect(
      transitions.map((row) => (row.payload as Record<string, unknown>).stage),
    ).toEqual(["capture", "diagnosis", "patch", "patch"]);
    const patchTransitions = transitions.filter(
      (row) => (row.payload as Record<string, unknown>).stage === "patch",
    );
    expect(
      patchTransitions.map((row) => {
        const payload = row.payload as Record<string, unknown>;
        return `${String(payload.from)}->${String(payload.to)}`;
      }),
    ).toEqual(["diagnosed->patching", "patching->patched"]);
    expect(await failureAuditRows(failureId, "patch_refused")).toHaveLength(0);
  }, 30_000);
});
