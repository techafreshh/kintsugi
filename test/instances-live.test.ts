import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import { createAuditService } from "../apps/server/src/audit/index.js";
import { createAuthService } from "../apps/server/src/auth/service.js";
import { createWebhookCaptureService } from "../apps/server/src/capture/index.js";
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_COOKIE_NAME,
} from "../apps/server/src/auth/session.js";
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
  decryptApiKey,
  hashWebhookSecret,
  hashWebhookToken,
  loadEncryptionConfig,
} from "../apps/server/src/security/crypto.js";

/**
 * Instance lifecycle contract (issue #89): static migration assertions plus
 * a live Postgres suite proving encrypted key storage/AAD, health probe
 * metadata, cross-tenant 404 isolation under RLS, rotation hash-only secret
 * replacement, and disconnect token revocation.
 */

const migrationSql = readFileSync("apps/server/migrations/0005_instances.sql", "utf8");

describe("instance migration contract", () => {
  it("adds encrypted-key, hash, health, and disconnect columns plus the active token index", () => {
    for (const column of [
      "api_key_encrypted text",
      "encryption_key_id text",
      "webhook_token_hash text",
      "webhook_secret_hash text",
      "deployment_type text",
      "scopes jsonb NOT NULL DEFAULT '[]'::jsonb",
      "health_status text",
      "last_checked_at timestamptz",
      "disconnected_at timestamptz",
    ]) {
      const escaped = column.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(migrationSql).toMatch(
        new RegExp(`ALTER TABLE instances ADD COLUMN IF NOT EXISTS ${escaped};`, "i"),
      );
    }
    expect(migrationSql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS instances_webhook_token_hash_uidx\s+ON instances \(webhook_token_hash\)\s+WHERE webhook_token_hash IS NOT NULL;/i,
    );
    expect(migrationSql).not.toMatch(/CREATE TABLE/i);
  });
});

function fixture(parts: string[]): string {
  return parts.join("");
}

const API_KEY = fixture(["live", "-n8n-", "api-key-", "original"]);
const NEW_API_KEY = fixture(["live", "-n8n-", "api-key-", "rotated"]);
const ENCRYPTION_HEX = "a".repeat(64);

function cookie(token: string): Record<string, string> {
  return { cookie: `${SESSION_COOKIE_NAME}=${token}` };
}

function postJson(
  app: ReturnType<typeof createApp>,
  path: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<Response> {
  return Promise.resolve(
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

interface N8nStub {
  baseUrl: string;
  requests: RecordedRequest[];
  close: () => Promise<void>;
}

function startN8nStub(
  scopes: string[] = ["workflow:read", "workflow:write"],
): Promise<N8nStub> {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      requests.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [], scopes }));
    });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        requests,
        close: () =>
          new Promise<void>((resolveClose) => {
            server.closeIdleConnections();
            server.closeAllConnections();
            server.close(() => resolveClose());
          }),
      });
    });
  });
}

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

describeLive("instances against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_instances_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let stub: N8nStub | undefined;
  let tenantAId = "";
  let tenantBId = "";
  let userIdA = "";
  let artifactsRoot = "";
  let tokenA = "";
  let tokenB = "";
  let app: ReturnType<typeof createApp>;
  const encryption = loadEncryptionConfig({
    KINTSUGI_ENCRYPTION_KEY: ENCRYPTION_HEX,
    KINTSUGI_ENCRYPTION_KEY_ID: "live-test-kid",
  });

  async function insertUserAndSession(
    tenantId: string,
    role: string,
    token: string,
  ): Promise<string> {
    return tenantScope(applicationPool!, tenantId).run(async (client) => {
      const userResult = await client.query(
        `INSERT INTO users (tenant_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [tenantId, `instances-${tenantId.slice(0, 8)}@example.test`, "Instances Test", role, null],
      );
      const userId = String(userResult.rows[0]?.id ?? "");
      await client.query(
        `INSERT INTO sessions (tenant_id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [tenantId, userId, hashSessionToken(token), new Date(Date.now() + 3600_000)],
      );
      return userId;
    });
  }

  async function fetchInstanceRow(tenantId: string, id: string): Promise<Record<string, unknown> | null> {
    return tenantScope(applicationPool!, tenantId).run(async (client) => {
      const result = await client.query(
        `SELECT id, status, api_key_encrypted, encryption_key_id,
                webhook_token_hash, webhook_secret_hash, deployment_type,
                scopes, health_status, last_checked_at, disconnected_at
         FROM instances
         WHERE id = $1`,
        [id],
      );
      return result.rows[0] ?? null;
    });
  }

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
    const tenantA = await createTenant(admin, { name: "Instances Tenant A", slug: `inst-a-${suffix}` });
    const tenantB = await createTenant(admin, { name: "Instances Tenant B", slug: `inst-b-${suffix}` });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;
    tokenA = generateSessionToken();
    tokenB = generateSessionToken();
    userIdA = await insertUserAndSession(tenantAId, "owner", tokenA);
    await insertUserAndSession(tenantBId, "member", tokenB);

    artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-instances-live-"));
    stub = await startN8nStub();
    const auth = createAuthService({ repository: createAuthRepository(applicationPool) });
    const instances = createInstanceService({
      repository: createInstanceRepository(applicationPool),
      encryption,
    });
    const capture = createWebhookCaptureService({
      authenticateHook: (input) => instances.authenticateHook(input),
      repository: createCaptureRepository(applicationPool),
      artifacts: new ArtifactStore({ root: artifactsRoot }),
      enqueue: {
        async enqueue(job) {
          return job.failureId;
        },
      },
    });
    const audit = createAuditService({
      repository: createAuditRepository(applicationPool),
    });
    app = createApp({ auth, instances, capture, audit, publicUrl: null });
  }, 30_000);

  afterAll(async () => {
    if (stub !== undefined) await stub.close().catch(() => undefined);
    if (artifactsRoot !== "") {
      rmSync(artifactsRoot, { recursive: true, force: true });
    }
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

  it("onboards with encrypted key/probe, isolates tenants, rotates secret, and disconnects", async () => {
    const n8nStub = stub!;
    const created = await postJson(
      app,
      "/api/instances",
      {
        label: "Live n8n",
        base_url: n8nStub.baseUrl,
        api_key: API_KEY,
      },
      cookie(tokenA),
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as Record<string, unknown>;
    const instanceId = String(body.id);
    const webhookToken = String(body.webhook_token);
    const webhookSecret = String(body.webhook_secret);
    const hookUrl = String(body.hook_url);
    expect(body.created).toBe(true);
    expect(body.deployment_type).toBe("self_hosted");
    expect(Array.isArray(body.scopes)).toBe(true);
    expect(body.scopes).toEqual(["workflow:read", "workflow:write"]);
    expect(hookUrl).toBe(`http://localhost/hooks/${webhookToken}`);
    expect(JSON.stringify(body)).not.toContain(API_KEY);
    expect(JSON.stringify(body)).not.toContain("api_key_encrypted");
    expect(JSON.stringify(body)).not.toContain("webhook_secret_hash");

    expect(n8nStub.requests).toHaveLength(1);
    expect(n8nStub.requests[0]?.method).toBe("GET");
    expect(n8nStub.requests[0]?.url).toBe("/api/v1/workflows?limit=1");
    expect(n8nStub.requests[0]?.headers["x-n8n-api-key"]).toBe(API_KEY);

    const stored = await fetchInstanceRow(tenantAId, instanceId);
    expect(stored).not.toBeNull();
    const encrypted = String(stored?.api_key_encrypted);
    expect(encrypted).not.toContain(API_KEY);
    expect(stored?.encryption_key_id).toBe("live-test-kid");
    expect(stored?.webhook_token_hash).toBe(hashWebhookToken(webhookToken));
    expect(stored?.webhook_secret_hash).toBe(hashWebhookSecret(webhookSecret));
    expect(String(stored?.webhook_secret_hash)).not.toContain(webhookSecret);
    expect(stored?.deployment_type).toBe("self_hosted");
    expect(Array.isArray(stored?.scopes)).toBe(true);
    expect(stored?.scopes).toEqual(["workflow:read", "workflow:write"]);
    expect(stored?.status).toBe("active");
    expect(stored?.health_status).toBe("healthy");
    expect(stored?.last_checked_at).toBeInstanceOf(Date);
    expect(stored?.disconnected_at).toBeNull();
    expect(
      decryptApiKey(encrypted, {
        config: encryption,
        tenantId: tenantAId,
        instanceId,
      }),
    ).toBe(API_KEY);
    expect(() =>
      decryptApiKey(encrypted, {
        config: encryption,
        tenantId: tenantBId,
        instanceId,
      }),
    ).toThrow(/api_key_decryption_failed/);
    expect(await fetchInstanceRow(tenantBId, instanceId)).toBeNull();

    const detail = await app.request(`/api/instances/${instanceId}`, {
      headers: cookie(tokenA),
    });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody.deployment_type).toBe("self_hosted");
    expect(Array.isArray(detailBody.scopes)).toBe(true);
    expect(JSON.stringify(detailBody)).not.toContain(API_KEY);
    expect(JSON.stringify(detailBody)).not.toContain("webhook_secret");

    const crossTenantDetail = await app.request(`/api/instances/${instanceId}`, {
      headers: cookie(tokenB),
    });
    expect(crossTenantDetail.status).toBe(404);
    expect(await crossTenantDetail.json()).toEqual({ error: "not_found" });

    const listA = await app.request("/api/instances", { headers: cookie(tokenA) });
    expect(listA.status).toBe(200);
    const listABody = (await listA.json()) as { instances: Array<Record<string, unknown>> };
    expect(listABody.instances).toHaveLength(1);
    expect(listABody.instances[0]?.id).toBe(instanceId);
    const listB = await app.request("/api/instances", { headers: cookie(tokenB) });
    expect(await listB.json()).toEqual({ instances: [] });

    const hookPath = new URL(hookUrl).pathname;
    const hookOk = await app.request(hookPath, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-kintsugi-secret": webhookSecret,
      },
      body: JSON.stringify({ execution_id: "live-instance-exec-1" }),
    });
    expect(hookOk.status).toBe(200);
    const hookOkBody = (await hookOk.json()) as Record<string, unknown>;
    expect(hookOkBody).toMatchObject({ ok: true, created: true });
    expect(typeof hookOkBody.failure_id).toBe("string");
    const hookWrong = await app.request(hookPath, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-kintsugi-secret": "wrong-secret",
      },
      body: JSON.stringify({ execution_id: "live-instance-exec-1" }),
    });
    expect(hookWrong.status).toBe(401);
    const hookUnknown = await app.request("/hooks/whk_unknown-token", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-kintsugi-secret": webhookSecret,
      },
      body: JSON.stringify({ execution_id: "live-instance-exec-1" }),
    });
    expect(hookUnknown.status).toBe(404);

    const rotated = await postJson(
      app,
      `/api/instances/${instanceId}/rotate-key`,
      { api_key: NEW_API_KEY },
      cookie(tokenA),
    );
    expect(rotated.status).toBe(200);
    const rotatedBody = (await rotated.json()) as Record<string, unknown>;
    const newSecret = String(rotatedBody.webhook_secret);
    expect(rotatedBody.id).toBe(instanceId);
    expect(rotatedBody.rotated).toBe(true);
    expect(newSecret).not.toBe(webhookSecret);
    expect(JSON.stringify(rotatedBody)).not.toContain(NEW_API_KEY);

    const rotatedRow = await fetchInstanceRow(tenantAId, instanceId);
    const rotatedEncrypted = String(rotatedRow?.api_key_encrypted);
    expect(rotatedEncrypted).not.toBe(encrypted);
    expect(rotatedEncrypted).not.toContain(NEW_API_KEY);
    expect(rotatedRow?.encryption_key_id).toBe("live-test-kid");
    expect(rotatedRow?.webhook_token_hash).toBe(hashWebhookToken(webhookToken));
    expect(rotatedRow?.webhook_secret_hash).toBe(hashWebhookSecret(newSecret));
    expect(String(rotatedRow?.webhook_secret_hash)).not.toContain(newSecret);
    expect(
      decryptApiKey(rotatedEncrypted, {
        config: encryption,
        tenantId: tenantAId,
        instanceId,
      }),
    ).toBe(NEW_API_KEY);

    const oldSecretAfterRotate = await app.request(hookPath, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-kintsugi-secret": webhookSecret,
      },
      body: JSON.stringify({ execution_id: "live-instance-exec-2" }),
    });
    expect(oldSecretAfterRotate.status).toBe(401);
    const newSecretAfterRotate = await app.request(hookPath, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-kintsugi-secret": newSecret,
      },
      body: JSON.stringify({ execution_id: "live-instance-exec-2" }),
    });
    expect(newSecretAfterRotate.status).toBe(200);
    expect(await newSecretAfterRotate.json()).toMatchObject({
      ok: true,
      created: true,
    });

    const crossTenantRotate = await postJson(
      app,
      `/api/instances/${instanceId}/rotate-key`,
      { api_key: NEW_API_KEY },
      cookie(tokenB),
    );
    expect(crossTenantRotate.status).toBe(404);

    const crossTenantDelete = await app.request(`/api/instances/${instanceId}`, {
      method: "DELETE",
      headers: cookie(tokenB),
    });
    expect(crossTenantDelete.status).toBe(404);
    expect((await fetchInstanceRow(tenantAId, instanceId))?.status).toBe("active");

    const deleted = await app.request(`/api/instances/${instanceId}`, {
      method: "DELETE",
      headers: cookie(tokenA),
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({
      ok: true,
      id: instanceId,
      status: "disconnected",
    });

    const disconnectedRow = await fetchInstanceRow(tenantAId, instanceId);
    expect(disconnectedRow?.status).toBe("disconnected");
    expect(disconnectedRow?.webhook_token_hash).toBeNull();
    expect(disconnectedRow?.webhook_secret_hash).toBeNull();
    expect(disconnectedRow?.disconnected_at).toBeInstanceOf(Date);

    const listAfterDelete = await app.request("/api/instances", {
      headers: cookie(tokenA),
    });
    const listAfterBody = (await listAfterDelete.json()) as {
      instances: Array<Record<string, unknown>>;
    };
    expect(listAfterBody.instances).toHaveLength(1);
    expect(listAfterBody.instances[0]?.status).toBe("disconnected");

    const revokedHook = await app.request(hookPath, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-kintsugi-secret": newSecret,
      },
      body: JSON.stringify({ execution_id: "live-instance-exec-3" }),
    });
    expect(revokedHook.status).toBe(404);

    const auditResponse = await app.request("/api/audit", {
      headers: cookie(tokenA),
    });
    expect(auditResponse.status).toBe(200);
    const auditBody = (await auditResponse.json()) as {
      events: Array<Record<string, unknown>>;
    };
    const instanceAudits = auditBody.events.filter(
      (event) =>
        event.action === "instance_created" ||
        event.action === "instance_key_rotated" ||
        event.action === "instance_disconnected",
    );
    expect(instanceAudits).toHaveLength(3);
    expect(instanceAudits.map((event) => event.action)).toEqual([
      "instance_disconnected",
      "instance_key_rotated",
      "instance_created",
    ]);
    for (const event of instanceAudits) {
      expect(event.target).toBe(instanceId);
      expect(event.actor).toBe(userIdA);
    }
    const createdAudit = instanceAudits.find(
      (event) => event.action === "instance_created",
    );
    expect(createdAudit?.payload).toMatchObject({
      instance_id: instanceId,
      tenant_id: tenantAId,
      label: "Live n8n",
      base_url: n8nStub.baseUrl,
      status: "active",
      deployment_type: "self_hosted",
      health_status: "healthy",
      scopes: ["workflow:read", "workflow:write"],
      action: "create",
      event: "instance_created",
      stage: "instance",
      actor: userIdA,
    });
    const rotatedAudit = instanceAudits.find(
      (event) => event.action === "instance_key_rotated",
    );
    expect(rotatedAudit?.payload).toMatchObject({
      instance_id: instanceId,
      tenant_id: tenantAId,
      label: "Live n8n",
      base_url: n8nStub.baseUrl,
      status: "active",
      rotated: true,
      webhook_secret_rotated: true,
      action: "rotate_key",
      event: "instance_key_rotated",
      stage: "instance",
      actor: userIdA,
    });
    const allAuditPayloads = JSON.stringify(
      instanceAudits.map((event) => event.payload),
    );
    const secrets = [
      API_KEY,
      NEW_API_KEY,
      webhookSecret,
      newSecret,
      encrypted,
      rotatedEncrypted,
      String(stored?.api_key_encrypted ?? ""),
      String(stored?.webhook_token_hash ?? ""),
      String(stored?.webhook_secret_hash ?? ""),
    ].filter((value) => value !== "");
    expect(secrets.length).toBeGreaterThanOrEqual(8);
    for (const secret of secrets) {
      expect(allAuditPayloads).not.toContain(secret);
    }
    for (const field of [
      "api_key_encrypted",
      "webhook_token_hash",
      "webhook_secret_hash",
      "encryption_key_id",
    ]) {
      expect(allAuditPayloads).not.toContain(field);
    }
    const disconnectedAudit = instanceAudits.find(
      (event) => event.action === "instance_disconnected",
    );
    expect(disconnectedAudit?.payload).toMatchObject({
      instance_id: instanceId,
      tenant_id: tenantAId,
      label: "Live n8n",
      base_url: n8nStub.baseUrl,
      from: "active",
      to: "disconnected",
      status: "disconnected",
      action: "disconnect",
      event: "instance_disconnected",
      stage: "instance",
      actor: userIdA,
    });

    const verifyResponse = await app.request("/api/audit/verify", {
      headers: cookie(tokenA),
    });
    expect(verifyResponse.status).toBe(200);
    expect(await verifyResponse.json()).toEqual({ valid: true });

    const tenantBAudit = await app.request("/api/audit", {
      headers: cookie(tokenB),
    });
    expect(tenantBAudit.status).toBe(200);
    expect(await tenantBAudit.json()).toEqual({
      ok: true,
      events: [],
      audit_events: [],
    });
  });

  it("serves legacy placeholder rows as [] without altering legitimate scopes", async () => {
    const legacyId = randomUUID();
    const singleId = randomUUID();
    const multiId = randomUUID();
    await tenantScope(applicationPool!, tenantAId).run(async (client) => {
      const insert = `INSERT INTO instances (
          id, tenant_id, name, base_url, status, deployment_type,
          scopes, health_status
        ) VALUES ($1, $2, $3, $4, 'active', 'self_hosted', $5::jsonb, 'healthy')`;
      await client.query(insert, [
        legacyId,
        tenantAId,
        "Legacy scopes",
        "https://legacy.example.test",
        JSON.stringify(["workflows:read"]),
      ]);
      await client.query(insert, [
        singleId,
        tenantAId,
        "Single scope",
        "https://single.example.test",
        JSON.stringify(["workflow:read"]),
      ]);
      await client.query(insert, [
        multiId,
        tenantAId,
        "Multi scope",
        "https://multi.example.test",
        JSON.stringify(["workflows:read", "workflows:write"]),
      ]);
    });

    const listResponse = await app.request("/api/instances", {
      headers: cookie(tokenA),
    });
    expect(listResponse.status).toBe(200);
    const listed = (await listResponse.json()) as {
      instances: Array<Record<string, unknown>>;
    };
    const byId = new Map(listed.instances.map((row) => [String(row.id), row]));
    expect(byId.get(legacyId)?.scopes).toEqual([]);
    expect(byId.get(singleId)?.scopes).toEqual(["workflow:read"]);
    expect(byId.get(multiId)?.scopes).toEqual([
      "workflows:read",
      "workflows:write",
    ]);

    for (const [id, expected] of [
      [legacyId, []],
      [singleId, ["workflow:read"]],
      [multiId, ["workflows:read", "workflows:write"]],
    ] as const) {
      const detail = await app.request(`/api/instances/${id}`, {
        headers: cookie(tokenA),
      });
      expect(detail.status).toBe(200);
      const body = (await detail.json()) as Record<string, unknown>;
      expect(body.scopes).toEqual(expected);
    }
  });

  it("normalizes a legacy placeholder probe result on onboarding", async () => {
    const legacyStub = await startN8nStub(["workflows:read"]);
    try {
      const created = await postJson(
        app,
        "/api/instances",
        {
          label: "Legacy probe",
          base_url: legacyStub.baseUrl,
          api_key: API_KEY,
        },
        cookie(tokenA),
      );
      expect(created.status).toBe(201);
      const body = (await created.json()) as Record<string, unknown>;
      expect(body.scopes).toEqual([]);
      const stored = await fetchInstanceRow(tenantAId, String(body.id));
      expect(stored?.scopes).toEqual([]);
    } finally {
      await legacyStub.close();
    }
  });
});

describeLive("instance legacy scope migration upgrade", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_instance_scopes_${process.pid}_${suffix}`;

  it("backfills pre-0021 placeholder rows and preserves legitimate scopes", async () => {
    const baseAdmin = createAdminPool(baseDatabaseUrl, { max: 1 });
    await baseAdmin.query(`CREATE DATABASE ${databaseName}`);
    const testUrl = new URL(baseDatabaseUrl);
    testUrl.pathname = `/${databaseName}`;
    const admin = createAdminPool(testUrl.toString(), { max: 2 });
    admin.on("error", () => undefined);
    try {
      const client = await admin.connect();
      try {
        const all = await loadMigrations();
        const pre = all.filter(
          (migration) =>
            migration.name < "0021_instance_legacy_scope_cleanup.sql",
        );
        await runMigrations(client as unknown as MigrationClient, pre);

        const tenantId = String(
          (
            await client.query(
              `INSERT INTO tenants (name, slug) VALUES ('Legacy Scope', $1) RETURNING id`,
              [`legacy-scope-${suffix}`],
            )
          ).rows[0]?.id,
        );
        const legacyId = randomUUID();
        const singleId = randomUUID();
        const multiId = randomUUID();
        const updatedAt = "2026-01-01T00:00:00.000Z";
        const insert = `INSERT INTO instances (
            id, tenant_id, name, base_url, status, deployment_type,
            scopes, health_status, updated_at
          ) VALUES ($1, $2, $3, $4, 'active', 'self_hosted', $5::jsonb, 'healthy', $6::timestamptz)`;
        const rows: Array<[string, string[]]> = [
          [legacyId, ["workflows:read"]],
          [singleId, ["workflow:read"]],
          [multiId, ["workflows:read", "workflows:write"]],
        ];
        for (const [id, scopes] of rows) {
          await client.query(insert, [
            id,
            tenantId,
            `Scope ${id.slice(0, 4)}`,
            "https://scope.example.test",
            JSON.stringify(scopes),
            updatedAt,
          ]);
        }

        const report = await runMigrations(
          client as unknown as MigrationClient,
          all,
        );
        expect(report).toEqual({
          applied: ["0021_instance_legacy_scope_cleanup.sql"],
          pending: [],
        });

        const result = await client.query(
          `SELECT id, scopes, updated_at FROM instances
           WHERE tenant_id = $1 ORDER BY id`,
          [tenantId],
        );
        const byId = new Map(
          result.rows.map((row) => [String(row.id), row]),
        );
        expect(byId.get(legacyId)?.scopes).toEqual([]);
        expect(byId.get(singleId)?.scopes).toEqual(["workflow:read"]);
        expect(byId.get(multiId)?.scopes).toEqual([
          "workflows:read",
          "workflows:write",
        ]);
        for (const id of [legacyId, singleId, multiId]) {
          expect(
            (byId.get(id)?.updated_at as Date).toISOString(),
          ).toBe(updatedAt);
        }
      } finally {
        client.release();
      }
    } finally {
      await admin.end().catch(() => undefined);
      await baseAdmin
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
      await baseAdmin.end().catch(() => undefined);
    }
  }, 60_000);
});
