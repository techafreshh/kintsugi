import { describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";
import { createApp } from "../apps/server/src/app.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import {
  createInstanceService,
  type CreateInstanceInput,
  type CreateInstanceResult,
  type HookAuthResult,
  type InstanceRecord,
  type InstanceRepository,
  type InstanceService,
  type RotateKeyInput,
  type RotateKeyRecord,
  type RotateKeyResult,
} from "../apps/server/src/instances/service.js";
import { loadEncryptionConfig } from "../apps/server/src/security/crypto.js";
import {
  decryptApiKey,
  hashWebhookSecret,
  hashWebhookToken,
} from "../apps/server/src/security/crypto.js";

function fixture(parts: string[]): string {
  return parts.join("");
}

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_INSTANCE_ID = "44444444-4444-4444-8444-444444444444";
const TOKEN_A = "session-token-tenant-a";
const TOKEN_B = "session-token-tenant-b";
const PLAINTEXT_KEY = fixture(["n8n", "-api-", "key-", "plain"]);
const NEW_PLAINTEXT_KEY = fixture(["n8n", "-api-", "key-", "rotated"]);
const WEBHOOK_TOKEN = "whk_test-webhook-token";
const WEBHOOK_SECRET = "whs_test-webhook-secret";
const NEW_WEBHOOK_SECRET = "whs_test-webhook-secret-new";
const CONTEXT_A: AuthContext = {
  tenantId: TENANT_A,
  userId: USER_A,
  role: "owner",
};
const CONTEXT_B: AuthContext = {
  tenantId: TENANT_B,
  userId: USER_B,
  role: "member",
};

class FakeAuth implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_A) return CONTEXT_A;
    if (token === TOKEN_B) return CONTEXT_B;
    return null;
  }

  async logout(_token: string, _tenantId: string): Promise<void> {}
}

function cookie(token: string): Record<string, string> {
  return { cookie: `theme=dark; kintsugi_session=${token}` };
}

function makeRecord(overrides: Partial<InstanceRecord> = {}): InstanceRecord {
  const createdAt = new Date("2026-01-02T03:04:05.000Z");
  return {
    id: INSTANCE_ID,
    tenantId: TENANT_A,
    label: "Ops n8n",
    baseUrl: "https://n8n.example.test",
    status: "active",
    apiKeyEncrypted: "ciphertext-should-never-leak",
    encryptionKeyId: "test-kid",
    webhookTokenHash: hashWebhookToken(WEBHOOK_TOKEN),
    webhookSecretHash: hashWebhookSecret(WEBHOOK_SECRET),
    deploymentType: "self_hosted",
    scopes: ["workflow:read", "workflow:execute"],
    healthStatus: "healthy",
    lastCheckedAt: createdAt,
    disconnectedAt: null,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

class FakeInstanceService implements InstanceService {
  records = new Map<string, InstanceRecord[]>();
  createInputs: CreateInstanceInput[] = [];
  rotateInputs: Array<{
    tenantId: string;
    id: string;
    input: RotateKeyInput | undefined;
  }> = [];
  hookInputs: Array<{ token: string; secret: string | null }> = [];
  listTenants: string[] = [];
  getTenants: string[] = [];
  disconnectCalls: Array<{ tenantId: string; id: string }> = [];
  createResult: CreateInstanceResult | null = null;
  rotateResult: RotateKeyResult | null = null;
  hookResult: HookAuthResult = { status: "not_found" };
  disconnectResult: InstanceRecord | null = null;

  async create(input: CreateInstanceInput): Promise<CreateInstanceResult> {
    this.createInputs.push(input);
    if (this.createResult === null) throw new Error("createResult not set");
    return this.createResult;
  }

  async list(tenantId: string): Promise<InstanceRecord[]> {
    this.listTenants.push(tenantId);
    return this.records.get(tenantId) ?? [];
  }

  async get(tenantId: string, id: string): Promise<InstanceRecord | null> {
    this.getTenants.push(tenantId);
    const expectedId = tenantId === TENANT_A ? id : "__other__";
    return (
      (this.records.get(tenantId) ?? []).find((row) => row.id === expectedId) ??
      null
    );
  }

  async rotateKey(
    tenantId: string,
    id: string,
    input?: RotateKeyInput,
  ): Promise<RotateKeyResult | null> {
    this.rotateInputs.push({ tenantId, id, input });
    return this.rotateResult;
  }

  async disconnect(
    tenantId: string,
    id: string,
  ): Promise<InstanceRecord | null> {
    this.disconnectCalls.push({ tenantId, id });
    return this.disconnectResult;
  }

  async authenticateHook(input: {
    token: string;
    secret: string | null;
  }): Promise<HookAuthResult> {
    this.hookInputs.push(input);
    return this.hookResult;
  }
}

function makeRouteApp(): {
  app: ReturnType<typeof createApp>;
  instances: FakeInstanceService;
} {
  const instances = new FakeInstanceService();
  const app = createApp({ auth: new FakeAuth(), instances });
  return { app, instances };
}

function postJson(
  app: ReturnType<typeof createApp>,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

describe("instance route auth guard", () => {
  it("returns 401 JSON with CSP for every /api/instances route without a session", async () => {
    const { app, instances } = makeRouteApp();
    const cases: Array<{ method: string; path: string }> = [
      { method: "GET", path: "/api/instances" },
      { method: "POST", path: "/api/instances" },
      { method: "GET", path: `/api/instances/${INSTANCE_ID}` },
      { method: "POST", path: `/api/instances/${INSTANCE_ID}/rotate-key` },
      { method: "DELETE", path: `/api/instances/${INSTANCE_ID}` },
    ];
    for (const { method, path } of cases) {
      const res = await app.request(path, { method });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
        API_CONTENT_SECURITY_POLICY,
      );
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    expect(instances.createInputs).toHaveLength(0);
    expect(instances.listTenants).toHaveLength(0);
    expect(instances.getTenants).toHaveLength(0);
    expect(instances.rotateInputs).toHaveLength(0);
    expect(instances.disconnectCalls).toHaveLength(0);
    expect(instances.hookInputs).toHaveLength(0);
  });
});

describe("GET /api/instances", () => {
  it("lists only public instance fields for the session tenant", async () => {
    const { app, instances } = makeRouteApp();
    instances.records.set(TENANT_A, [makeRecord()]);
    instances.records.set(TENANT_B, [
      makeRecord({ id: OTHER_INSTANCE_ID, tenantId: TENANT_B }),
    ]);

    const res = await app.request("/api/instances", { headers: cookie(TOKEN_A) });
    expect(res.status).toBe(200);
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    const json = (await res.json()) as { instances: Array<Record<string, unknown>> };
    expect(instances.listTenants).toEqual([TENANT_A]);
    expect(json.instances).toHaveLength(1);
    expect(json.instances[0]).toEqual({
      id: INSTANCE_ID,
      label: "Ops n8n",
      base_url: "https://n8n.example.test",
      status: "active",
      deployment_type: "self_hosted",
      scopes: ["workflow:read", "workflow:execute"],
      health_status: "healthy",
      last_checked_at: "2026-01-02T03:04:05.000Z",
      created_at: "2026-01-02T03:04:05.000Z",
      updated_at: "2026-01-02T03:04:05.000Z",
    });
    for (const forbidden of [
      "api_key",
      "api_key_encrypted",
      "encryption_key_id",
      "webhook_token",
      "webhook_secret",
      "webhook_token_hash",
      "webhook_secret_hash",
      "hook_url",
    ]) {
      expect(JSON.stringify(json)).not.toContain(forbidden);
    }
  });

  it("returns an empty instances array when the tenant has none", async () => {
    const { app } = makeRouteApp();
    const res = await app.request("/api/instances", { headers: cookie(TOKEN_A) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ instances: [] });
  });
});

describe("POST /api/instances", () => {
  it("returns 201 with id, absolute hook_url, created:true, and one-time credentials", async () => {
    const { app, instances } = makeRouteApp();
    const record = makeRecord();
    instances.createResult = {
      instance: record,
      webhookToken: WEBHOOK_TOKEN,
      webhookSecret: WEBHOOK_SECRET,
    };

    const res = await postJson(
      app,
      "/api/instances",
      {
        label: "  Ops n8n  ",
        base_url: "  https://n8n.example.test  ",
        api_key: `  ${PLAINTEXT_KEY}  `,
      },
      {
        ...cookie(TOKEN_A),
        "x-forwarded-proto": "https",
        "x-forwarded-host": "kintsugi.example",
      },
    );
    expect(res.status).toBe(201);
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    const json = (await res.json()) as Record<string, unknown>;
    expect(instances.createInputs).toEqual([
      {
        tenantId: TENANT_A,
        label: "Ops n8n",
        baseUrl: "https://n8n.example.test",
        apiKey: PLAINTEXT_KEY,
      },
    ]);
    expect(json).toMatchObject({
      id: INSTANCE_ID,
      label: "Ops n8n",
      base_url: "https://n8n.example.test",
      status: "active",
      deployment_type: "self_hosted",
      scopes: ["workflow:read", "workflow:execute"],
      health_status: "healthy",
      created: true,
      hook_url: `https://kintsugi.example/hooks/${WEBHOOK_TOKEN}`,
      webhook_token: WEBHOOK_TOKEN,
      webhook_secret: WEBHOOK_SECRET,
    });
    const serialized = JSON.stringify(json);
    expect(serialized).not.toContain(PLAINTEXT_KEY);
    expect(serialized).not.toContain("api_key");
    expect(serialized).not.toContain("ciphertext-should-never-leak");
    expect(serialized).not.toContain("webhook_secret_hash");
    expect(serialized).not.toContain("webhook_token_hash");
  });

  it("accepts aliases and builds hook_url from the direct request origin", async () => {
    const { app, instances } = makeRouteApp();
    instances.createResult = {
      instance: makeRecord(),
      webhookToken: WEBHOOK_TOKEN,
      webhookSecret: WEBHOOK_SECRET,
    };
    const res = await postJson(
      app,
      "http://localhost/api/instances",
      {
        name: "Alias",
        baseUrl: "http://localhost:5678",
        apiKey: PLAINTEXT_KEY,
      },
      cookie(TOKEN_A),
    );
    expect(res.status).toBe(201);
    expect(instances.createInputs[0]).toMatchObject({
      label: "Alias",
      baseUrl: "http://localhost:5678",
      apiKey: PLAINTEXT_KEY,
    });
    expect((await res.json() as Record<string, unknown>).hook_url).toBe(
      `http://localhost/hooks/${WEBHOOK_TOKEN}`,
    );
  });

  it("rejects malformed and invalid payloads with 400 without calling the service", async () => {
    const { app, instances } = makeRouteApp();
    const raw = await app.request("/api/instances", {
      method: "POST",
      headers: { ...cookie(TOKEN_A), "content-type": "application/json" },
      body: "{",
    });
    expect(raw.status).toBe(400);
    expect(await raw.json()).toEqual({ error: "invalid_request" });

    const invalidBodies: unknown[] = [
      {},
      [],
      null,
      { base_url: "http://n8n.test", api_key: PLAINTEXT_KEY },
      { label: "x", api_key: PLAINTEXT_KEY },
      { label: "x", base_url: "http://n8n.test" },
      { label: "   ", base_url: "http://n8n.test", api_key: PLAINTEXT_KEY },
      { label: "x", base_url: "ftp://n8n.test", api_key: PLAINTEXT_KEY },
      { label: "x", base_url: "not-a-url", api_key: PLAINTEXT_KEY },
      { label: 42, base_url: "http://n8n.test", api_key: PLAINTEXT_KEY },
      { label: "x", base_url: "http://n8n.test", api_key: "" },
      { label: "x", base_url: "http://n8n.test", api_key: null },
    ];
    for (const body of invalidBodies) {
      const res = await postJson(app, "/api/instances", body, cookie(TOKEN_A));
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }
    expect(instances.createInputs).toHaveLength(0);
  });
});

describe("GET /api/instances/:id", () => {
  it("returns public detail fields and hides another tenant's instance as 404", async () => {
    const { app, instances } = makeRouteApp();
    instances.records.set(TENANT_A, [makeRecord()]);

    const detail = await app.request(`/api/instances/${INSTANCE_ID}`, {
      headers: cookie(TOKEN_A),
    });
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({
      id: INSTANCE_ID,
      deployment_type: "self_hosted",
      scopes: ["workflow:read", "workflow:execute"],
    });

    const crossTenant = await app.request(`/api/instances/${INSTANCE_ID}`, {
      headers: cookie(TOKEN_B),
    });
    expect(crossTenant.status).toBe(404);
    expect(crossTenant.headers.get("content-type")).toContain("application/json");
    expect(await crossTenant.json()).toEqual({ error: "not_found" });
    expect(instances.getTenants).toEqual([TENANT_A, TENANT_B]);
  });

  it("returns 404 JSON for unknown and malformed ids", async () => {
    const { app, instances } = makeRouteApp();
    for (const id of ["not-a-uuid", "123", "..%2Fescape"]) {
      const res = await app.request(`/api/instances/${id}`, {
        headers: cookie(TOKEN_A),
      });
      expect(res.status, id).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
    expect(instances.getTenants).toHaveLength(0);

    const unknown = await app.request(`/api/instances/${OTHER_INSTANCE_ID}`, {
      headers: cookie(TOKEN_A),
    });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "not_found" });
    expect(instances.getTenants).toEqual([TENANT_A]);
  });
});

describe("POST /api/instances/:id/rotate-key", () => {
  it("returns the rotated marker and new webhook secret without leaking hashes", async () => {
    const { app, instances } = makeRouteApp();
    const rotatedRecord = makeRecord({
      webhookSecretHash: hashWebhookSecret(NEW_WEBHOOK_SECRET),
      updatedAt: new Date("2026-01-03T00:00:00.000Z"),
    });
    instances.rotateResult = {
      instance: rotatedRecord,
      webhookSecret: NEW_WEBHOOK_SECRET,
    };

    const res = await postJson(
      app,
      `/api/instances/${INSTANCE_ID}/rotate-key`,
      { api_key: ` ${NEW_PLAINTEXT_KEY} ` },
      cookie(TOKEN_A),
    );
    expect(res.status).toBe(200);
    expect(instances.rotateInputs).toEqual([
      { tenantId: TENANT_A, id: INSTANCE_ID, input: { apiKey: NEW_PLAINTEXT_KEY } },
    ]);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toMatchObject({
      id: INSTANCE_ID,
      rotated: true,
      webhook_secret: NEW_WEBHOOK_SECRET,
    });
    const serialized = JSON.stringify(json);
    expect(serialized).not.toContain(NEW_PLAINTEXT_KEY);
    expect(serialized).not.toContain("api_key");
    expect(serialized).not.toContain("webhook_secret_hash");
    expect(serialized).not.toContain(hashWebhookSecret(NEW_WEBHOOK_SECRET));
  });

  it("accepts an empty body and malformed payloads fail with 400", async () => {
    const { app, instances } = makeRouteApp();
    instances.rotateResult = {
      instance: makeRecord(),
      webhookSecret: NEW_WEBHOOK_SECRET,
    };
    const empty = await app.request(`/api/instances/${INSTANCE_ID}/rotate-key`, {
      method: "POST",
      headers: cookie(TOKEN_A),
    });
    expect(empty.status).toBe(200);
    expect(instances.rotateInputs.at(-1)).toEqual({
      tenantId: TENANT_A,
      id: INSTANCE_ID,
      input: {},
    });

    const bad = await app.request(`/api/instances/${INSTANCE_ID}/rotate-key`, {
      method: "POST",
      headers: { ...cookie(TOKEN_A), "content-type": "application/json" },
      body: "{",
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "invalid_request" });

    for (const body of [[], { api_key: 42 }, { api_key: "   " }, null]) {
      const res = await postJson(
        app,
        `/api/instances/${INSTANCE_ID}/rotate-key`,
        body,
        cookie(TOKEN_A),
      );
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(instances.rotateInputs).toHaveLength(1);
  });

  it("returns 404 for unknown/malformed ids", async () => {
    const { app, instances } = makeRouteApp();
    const badId = await app.request("/api/instances/nope/rotate-key", {
      method: "POST",
      headers: cookie(TOKEN_A),
    });
    expect(badId.status).toBe(404);
    expect(await badId.json()).toEqual({ error: "not_found" });

    const unknown = await app.request(`/api/instances/${INSTANCE_ID}/rotate-key`, {
      method: "POST",
      headers: cookie(TOKEN_A),
    });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "not_found" });
    expect(instances.rotateInputs).toHaveLength(1);
  });
});

describe("DELETE /api/instances/:id", () => {
  it("returns the disconnected status and 404 for unknown/malformed ids", async () => {
    const { app, instances } = makeRouteApp();
    instances.disconnectResult = makeRecord({
      status: "disconnected",
      webhookTokenHash: null,
      webhookSecretHash: null,
      disconnectedAt: new Date("2026-01-04T00:00:00.000Z"),
    });
    const res = await app.request(`/api/instances/${INSTANCE_ID}`, {
      method: "DELETE",
      headers: cookie(TOKEN_A),
    });
    expect(res.status).toBe(200);
    expect(instances.disconnectCalls).toEqual([
      { tenantId: TENANT_A, id: INSTANCE_ID },
    ]);
    expect(await res.json()).toEqual({
      ok: true,
      id: INSTANCE_ID,
      status: "disconnected",
    });

    const bad = await app.request("/api/instances/not-a-uuid", {
      method: "DELETE",
      headers: cookie(TOKEN_A),
    });
    expect(bad.status).toBe(404);
    expect(await bad.json()).toEqual({ error: "not_found" });

    instances.disconnectResult = null;
    const unknown = await app.request(`/api/instances/${INSTANCE_ID}`, {
      method: "DELETE",
      headers: cookie(TOKEN_A),
    });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "not_found" });
  });
});

describe("POST /hooks/:token", () => {
  it("is public, authenticates header/authorization/body secrets, and maps hook results", async () => {
    const { app, instances } = makeRouteApp();
    instances.hookResult = { status: "ok", instance: makeRecord() };

    const headerSecret = await app.request(`/hooks/${WEBHOOK_TOKEN}`, {
      method: "POST",
      headers: { "x-webhook-secret": WEBHOOK_SECRET },
    });
    expect(headerSecret.status).toBe(200);
    expect(headerSecret.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(await headerSecret.json()).toEqual({ ok: true });
    expect(instances.hookInputs.at(-1)).toEqual({
      token: WEBHOOK_TOKEN,
      secret: WEBHOOK_SECRET,
    });

    await app.request(`/hooks/${WEBHOOK_TOKEN}`, {
      method: "POST",
      headers: { "x-kintsugi-webhook-secret": WEBHOOK_SECRET },
    });
    expect(instances.hookInputs.at(-1)).toEqual({
      token: WEBHOOK_TOKEN,
      secret: WEBHOOK_SECRET,
    });

    await app.request(`/hooks/${WEBHOOK_TOKEN}`, {
      method: "POST",
      headers: { authorization: `Bearer ${WEBHOOK_SECRET}` },
    });
    expect(instances.hookInputs.at(-1)).toEqual({
      token: WEBHOOK_TOKEN,
      secret: WEBHOOK_SECRET,
    });

    await app.request(`/hooks/${WEBHOOK_TOKEN}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payload: {}, secret: WEBHOOK_SECRET }),
    });
    expect(instances.hookInputs.at(-1)).toEqual({
      token: WEBHOOK_TOKEN,
      secret: WEBHOOK_SECRET,
    });

    await app.request(`/hooks/${WEBHOOK_TOKEN}?secret=${WEBHOOK_SECRET}`, {
      method: "POST",
    });
    expect(instances.hookInputs.at(-1)).toEqual({
      token: WEBHOOK_TOKEN,
      secret: null,
    });

    instances.hookResult = { status: "unauthorized" };
    const unauthorized = await app.request(`/hooks/${WEBHOOK_TOKEN}`, {
      method: "POST",
      headers: { "x-webhook-secret": "wrong" },
    });
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toEqual({ error: "unauthorized" });

    instances.hookResult = { status: "not_found" };
    const missing = await app.request(`/hooks/${WEBHOOK_TOKEN}`, {
      method: "POST",
      headers: { "x-webhook-secret": WEBHOOK_SECRET },
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });
});

class MemoryInstanceRepository implements InstanceRepository {
  readonly rows = new Map<string, InstanceRecord>();

  async listByTenant(tenantId: string): Promise<InstanceRecord[]> {
    return [...this.rows.values()]
      .filter((row) => row.tenantId === tenantId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  }

  async findById(tenantId: string, id: string): Promise<InstanceRecord | null> {
    const row = this.rows.get(id);
    return row !== undefined && row.tenantId === tenantId ? { ...row } : null;
  }

  async create(input: InstanceRecord): Promise<InstanceRecord> {
    this.rows.set(input.id, { ...input });
    return { ...input };
  }

  async updateRotatedKey(input: RotateKeyRecord): Promise<InstanceRecord | null> {
    const row = this.rows.get(input.id);
    if (row === undefined || row.tenantId !== input.tenantId || row.status !== "active") {
      return null;
    }
    const updated: InstanceRecord = {
      ...row,
      apiKeyEncrypted: input.apiKeyEncrypted,
      encryptionKeyId: input.encryptionKeyId,
      webhookSecretHash: input.webhookSecretHash,
      updatedAt: input.updatedAt,
    };
    this.rows.set(input.id, updated);
    return { ...updated };
  }

  async disconnect(
    tenantId: string,
    id: string,
    at: Date,
  ): Promise<InstanceRecord | null> {
    const row = this.rows.get(id);
    if (row === undefined || row.tenantId !== tenantId) return null;
    const updated: InstanceRecord = {
      ...row,
      status: "disconnected",
      webhookTokenHash: null,
      webhookSecretHash: null,
      disconnectedAt: at,
      updatedAt: at,
    };
    this.rows.set(id, updated);
    return { ...updated };
  }

  async findActiveByWebhookTokenHash(
    tokenHash: string,
  ): Promise<InstanceRecord | null> {
    for (const row of this.rows.values()) {
      if (
        row.status === "active" &&
        row.webhookTokenHash === tokenHash
      ) {
        return { ...row };
      }
    }
    return null;
  }
}

describe("instance lifecycle over the real service", () => {
  function makeLifecycleApp() {
    const repository = new MemoryInstanceRepository();
    const encryption = loadEncryptionConfig({
      KINTSUGI_ENCRYPTION_KEY: "a".repeat(64),
      KINTSUGI_ENCRYPTION_KEY_ID: "lifecycle-kid",
    });
    const service = createInstanceService({
      repository,
      encryption,
      probe: async () => ({
        ok: true,
        deploymentType: "cloud",
        scopes: ["workflow:read", "workflow:write"],
        httpStatus: 200,
      }),
    });
    const app = createApp({ auth: new FakeAuth(), instances: service });
    return { app, repository, encryption };
  }

  function hookRequest(
    app: ReturnType<typeof createApp>,
    hookUrl: string,
    secret: string | null,
  ): Promise<Response> {
    const path = new URL(hookUrl).pathname;
    return Promise.resolve(
      app.request(path, {
        method: "POST",
        headers: secret === null ? {} : { "x-webhook-secret": secret },
      }),
    );
  }

  it("encrypts keys, probes health, rotates secrets, and disconnects with revocation", async () => {
    const { app, repository, encryption } = makeLifecycleApp();

    const created = await postJson(
      app,
      "/api/instances",
      {
        label: "Lifecycle",
        base_url: "https://acme.app.n8n.cloud/",
        api_key: PLAINTEXT_KEY,
      },
      cookie(TOKEN_A),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as Record<string, unknown>;
    const instanceId = String(createdBody.id);
    const hookUrl = String(createdBody.hook_url);
    const firstSecret = String(createdBody.webhook_secret);
    const firstToken = String(createdBody.webhook_token);
    expect(createdBody.created).toBe(true);
    expect(createdBody.deployment_type).toBe("cloud");
    expect(createdBody.scopes).toEqual(["workflow:read", "workflow:write"]);
    expect(hookUrl).toBe(`http://localhost/hooks/${firstToken}`);

    const stored = repository.rows.get(instanceId);
    expect(stored).toBeDefined();
    expect(stored?.apiKeyEncrypted).not.toBeNull();
    expect(stored?.apiKeyEncrypted).not.toContain(PLAINTEXT_KEY);
    expect(stored?.encryptionKeyId).toBe("lifecycle-kid");
    expect(stored?.webhookTokenHash).toBe(hashWebhookToken(firstToken));
    expect(stored?.webhookSecretHash).toBe(hashWebhookSecret(firstSecret));
    expect(stored?.webhookSecretHash).not.toContain(firstSecret);
    expect(
      decryptApiKey(String(stored?.apiKeyEncrypted), {
        config: encryption,
        tenantId: TENANT_A,
        instanceId,
      }),
    ).toBe(PLAINTEXT_KEY);

    const detail = await app.request(`/api/instances/${instanceId}`, {
      headers: cookie(TOKEN_A),
    });
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({
      id: instanceId,
      deployment_type: "cloud",
      scopes: ["workflow:read", "workflow:write"],
    });
    const otherTenant = await app.request(`/api/instances/${instanceId}`, {
      headers: cookie(TOKEN_B),
    });
    expect(otherTenant.status).toBe(404);
    expect(await otherTenant.json()).toEqual({ error: "not_found" });

    expect((await hookRequest(app, hookUrl, firstSecret)).status).toBe(200);
    expect((await hookRequest(app, hookUrl, "wrong-secret")).status).toBe(401);
    expect(
      (
        await app.request("/hooks/whk_unknown", {
          method: "POST",
          headers: { "x-webhook-secret": firstSecret },
        })
      ).status,
    ).toBe(404);

    const rotatedWithoutKey = await app.request(
      `/api/instances/${instanceId}/rotate-key`,
      { method: "POST", headers: cookie(TOKEN_A) },
    );
    expect(rotatedWithoutKey.status).toBe(200);
    const rotatedBody = (await rotatedWithoutKey.json()) as Record<string, unknown>;
    const secondSecret = String(rotatedBody.webhook_secret);
    expect(rotatedBody.rotated).toBe(true);
    expect(secondSecret).not.toBe(firstSecret);
    expect(repository.rows.get(instanceId)?.webhookSecretHash).toBe(
      hashWebhookSecret(secondSecret),
    );
    expect((await hookRequest(app, hookUrl, firstSecret)).status).toBe(401);
    expect((await hookRequest(app, hookUrl, secondSecret)).status).toBe(200);
    expect(
      decryptApiKey(String(repository.rows.get(instanceId)?.apiKeyEncrypted), {
        config: encryption,
        tenantId: TENANT_A,
        instanceId,
      }),
    ).toBe(PLAINTEXT_KEY);

    const rotatedWithKey = await postJson(
      app,
      `/api/instances/${instanceId}/rotate-key`,
      { new_api_key_ignored: true, api_key: NEW_PLAINTEXT_KEY },
      cookie(TOKEN_A),
    );
    expect(rotatedWithKey.status).toBe(200);
    const thirdSecret = String(
      ((await rotatedWithKey.json()) as Record<string, unknown>).webhook_secret,
    );
    const afterKeyRotation = repository.rows.get(instanceId);
    expect(afterKeyRotation?.apiKeyEncrypted).not.toContain(NEW_PLAINTEXT_KEY);
    expect(
      decryptApiKey(String(afterKeyRotation?.apiKeyEncrypted), {
        config: encryption,
        tenantId: TENANT_A,
        instanceId,
      }),
    ).toBe(NEW_PLAINTEXT_KEY);
    expect(afterKeyRotation?.webhookSecretHash).toBe(hashWebhookSecret(thirdSecret));
    expect((await hookRequest(app, hookUrl, secondSecret)).status).toBe(401);
    expect((await hookRequest(app, hookUrl, thirdSecret)).status).toBe(200);

    const crossTenantDelete = await app.request(`/api/instances/${instanceId}`, {
      method: "DELETE",
      headers: cookie(TOKEN_B),
    });
    expect(crossTenantDelete.status).toBe(404);
    expect(repository.rows.get(instanceId)?.status).toBe("active");

    const deleted = await app.request(`/api/instances/${instanceId}`, {
      method: "DELETE",
      headers: cookie(TOKEN_A),
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({
      ok: true,
      id: instanceId,
      status: "disconnected",
    });
    expect(repository.rows.get(instanceId)?.webhookTokenHash).toBeNull();
    expect(repository.rows.get(instanceId)?.webhookSecretHash).toBeNull();
    expect(repository.rows.get(instanceId)?.disconnectedAt).toBeInstanceOf(Date);

    const list = await app.request("/api/instances", { headers: cookie(TOKEN_A) });
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { instances: Array<Record<string, unknown>> };
    expect(listed.instances).toHaveLength(1);
    expect(listed.instances[0]?.status).toBe("disconnected");
    expect(listed.instances[0]?.id).toBe(instanceId);

    expect((await hookRequest(app, hookUrl, thirdSecret)).status).toBe(404);
  });
});
