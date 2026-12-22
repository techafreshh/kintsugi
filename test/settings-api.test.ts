import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";
import {
  createSettingsService,
  type SettingsService,
} from "../apps/server/src/settings/index.js";

/**
 * Workspace settings route and domain contract (issue #351): 401 without a
 * session, authenticated snake_case snapshot per role/tenant, blank/invalid
 * env defaults, env overrides, no-store header, and no secret leakage.
 */

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_OWNER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_MEMBER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_OWNER_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TOKEN_OWNER = "settings-owner";
const TOKEN_MEMBER = "settings-member";
const TOKEN_B = "settings-tenant-b";

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-settings-api-"));
afterAll(() => {
  rmSync(artifactsRoot, { recursive: true, force: true });
});

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_OWNER) {
      return { tenantId: TENANT_A, userId: USER_OWNER_A, role: "owner" };
    }
    if (token === TOKEN_MEMBER) {
      return { tenantId: TENANT_A, userId: USER_MEMBER_A, role: "member" };
    }
    if (token === TOKEN_B) {
      return { tenantId: TENANT_B, userId: USER_OWNER_B, role: "owner" };
    }
    return null;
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

function makeHarness(settings: SettingsService = createSettingsService({ env: {} })) {
  const app = createApp({
    auth: new FakeAuthService(),
    artifacts: new ArtifactStore({ root: artifactsRoot }),
    instances: instancesStub,
    capture: captureStub,
    settings,
  });
  return {
    app,
    ownerHeaders: { cookie: `kintsugi_session=${TOKEN_OWNER}` },
    memberHeaders: { cookie: `kintsugi_session=${TOKEN_MEMBER}` },
    tenantBHeaders: { cookie: `kintsugi_session=${TOKEN_B}` },
  };
}

const DEFAULT_SNAPSHOT = {
  ok: true,
  workspace: {
    tenant_id: TENANT_A,
    user_id: USER_OWNER_A,
    role: "owner",
  },
  capture: {
    max_payload_bytes: 1_048_576,
    rate_limit: 60,
    rate_window_ms: 60_000,
  },
  artifacts: {
    retention_days: 30,
  },
  publish: {
    poll_interval_ms: 500,
    poll_timeout_ms: 15_000,
  },
  notifications: {
    audit_log_enabled: true,
    channels: [],
  },
};

describe("GET /api/settings", () => {
  it("requires an authenticated session", async () => {
    const { app } = makeHarness();
    const response = await app.request("/api/settings");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  it("returns the blank-env default snapshot for an owner with no-store", async () => {
    const { app, ownerHeaders } = makeHarness();
    const response = await app.request("/api/settings", {
      headers: ownerHeaders,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(DEFAULT_SNAPSHOT);
  });

  it("returns the authenticated member identity and role", async () => {
    const { app, memberHeaders } = makeHarness();
    const response = await app.request("/api/settings", {
      headers: memberHeaders,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ...DEFAULT_SNAPSHOT,
      workspace: {
        tenant_id: TENANT_A,
        user_id: USER_MEMBER_A,
        role: "member",
      },
    });
  });

  it("scopes workspace identity to the caller tenant", async () => {
    const { app, tenantBHeaders } = makeHarness();
    const response = await app.request("/api/settings", {
      headers: tenantBHeaders,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      workspace: Record<string, string>;
    };
    expect(body.workspace).toEqual({
      tenant_id: TENANT_B,
      user_id: USER_OWNER_B,
      role: "owner",
    });
    expect(JSON.stringify(body)).not.toContain(TENANT_A);
    expect(JSON.stringify(body)).not.toContain(USER_OWNER_A);
  });

  it("reports env override values from the settings service", async () => {
    const settings = createSettingsService({
      env: {
        KINTSUGI_HOOK_MAX_BYTES: "2048",
        KINTSUGI_HOOK_RATE_LIMIT: "5",
        KINTSUGI_HOOK_RATE_WINDOW_MS: "1200",
        KINTSUGI_ARTIFACT_RETENTION_DAYS: "7",
        KINTSUGI_PUBLISH_POLL_INTERVAL_MS: "250",
        KINTSUGI_PUBLISH_POLL_TIMEOUT_MS: "9000",
      },
    });
    const { app, ownerHeaders } = makeHarness(settings);
    const response = await app.request("/api/settings", {
      headers: ownerHeaders,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ...DEFAULT_SNAPSHOT,
      capture: {
        max_payload_bytes: 2048,
        rate_limit: 5,
        rate_window_ms: 1200,
      },
      artifacts: { retention_days: 7 },
      publish: { poll_interval_ms: 250, poll_timeout_ms: 9000 },
    });
  });

  it("falls back to defaults for blank or invalid env values", async () => {
    const settings = createSettingsService({
      env: {
        KINTSUGI_HOOK_MAX_BYTES: "not-a-number",
        KINTSUGI_HOOK_RATE_LIMIT: "0",
        KINTSUGI_HOOK_RATE_WINDOW_MS: "   ",
        KINTSUGI_ARTIFACT_RETENTION_DAYS: "-5",
        KINTSUGI_PUBLISH_POLL_INTERVAL_MS: "abc",
        KINTSUGI_PUBLISH_POLL_TIMEOUT_MS: "0",
      },
    });
    const { app, ownerHeaders } = makeHarness(settings);
    const response = await app.request("/api/settings", {
      headers: ownerHeaders,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(DEFAULT_SNAPSHOT);
  });

  it("accepts zero retention days as a valid setting", async () => {
    const settings = createSettingsService({
      env: { KINTSUGI_ARTIFACT_RETENTION_DAYS: "0" },
    });
    const { app, ownerHeaders } = makeHarness(settings);
    const response = await app.request("/api/settings", {
      headers: ownerHeaders,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      artifacts: { retention_days: number };
    };
    expect(body.artifacts.retention_days).toBe(0);
  });

  it("never serializes secret env values, hook tokens, or artifact paths", async () => {
    const secrets = {
      OPENROUTER_API_KEY: "sk-or-secret-value",
      DATABASE_URL: "postgres://user:supersecret@db.internal:5432/kintsugi",
      KINTSUGI_ENCRYPTION_KEY: "encryption-secret-value",
      TELEGRAM_BOT_TOKEN: "telegram-secret-value",
      KINTSUGI_ARTIFACTS_DIR: "/srv/kintsugi/private-artifacts",
    };
    const settings = createSettingsService({
      env: {
        ...secrets,
        KINTSUGI_HOOK_MAX_BYTES: "4096",
      },
    });
    const { app, ownerHeaders } = makeHarness(settings);
    const response = await app.request("/api/settings", {
      headers: ownerHeaders,
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    for (const value of Object.values(secrets)) {
      expect(text).not.toContain(value);
    }
    expect(text).not.toContain("secret");
    expect(text).not.toContain("artifacts_dir");
    expect(text).not.toContain("/hooks/");
  });

  it("captures limits at service creation time through the public service port", () => {
    const settings = createSettingsService({
      env: { KINTSUGI_HOOK_RATE_LIMIT: "12" },
    });
    const snapshot = settings.snapshot({
      tenantId: TENANT_A,
      userId: USER_OWNER_A,
      role: "owner",
    });
    expect(snapshot.capture.rateLimit).toBe(12);
    expect(snapshot.notifications).toEqual({
      auditLogEnabled: true,
      channels: [],
    });
    expect(snapshot.workspace).toEqual({
      tenantId: TENANT_A,
      userId: USER_OWNER_A,
      role: "owner",
    });
  });
});
