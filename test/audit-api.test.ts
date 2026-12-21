import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import type {
  AuditEventRecord,
  AuditService,
  AuditVerifyResult,
} from "../apps/server/src/audit/index.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";

/**
 * Audit route contract (issue #102): authenticated tenant-scoped list
 * serialization/isolation and exact verify response bodies.
 */

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TOKEN_MEMBER = "audit-member";
const TOKEN_OWNER = "audit-owner";
const TOKEN_B = "audit-tenant-b";
const EVENT_A = "00000000-0000-4000-8000-0000000000a1";
const EVENT_B = "00000000-0000-4000-8000-0000000000b1";
const NOW = "2026-03-05T10:00:00.000Z";

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-audit-api-"));
afterAll(() => {
  rmSync(artifactsRoot, { recursive: true, force: true });
});

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_MEMBER) {
      return { tenantId: TENANT_A, userId: USER_A, role: "member" };
    }
    if (token === TOKEN_OWNER) {
      return { tenantId: TENANT_A, userId: USER_A, role: "owner" };
    }
    if (token === TOKEN_B) {
      return { tenantId: TENANT_B, userId: USER_B, role: "owner" };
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

class FakeAuditService implements AuditService {
  readonly calls: Array<{ method: string; tenantId: string }> = [];
  readonly eventsByTenant = new Map<string, AuditEventRecord[]>();
  readonly verifyByTenant = new Map<string, AuditVerifyResult>();

  async list(tenantId: string): Promise<AuditEventRecord[]> {
    this.calls.push({ method: "list", tenantId });
    return this.eventsByTenant.get(tenantId) ?? [];
  }

  async verify(tenantId: string): Promise<AuditVerifyResult> {
    this.calls.push({ method: "verify", tenantId });
    return this.verifyByTenant.get(tenantId) ?? { valid: true };
  }
}

function auditEvent(
  overrides: Partial<AuditEventRecord> = {},
): AuditEventRecord {
  return {
    id: EVENT_A,
    tenant_id: TENANT_A,
    actor: "owner-1",
    action: "status_transition",
    target: "patch-1",
    payload: { patch_id: "patch-1", action: "publish", to: "published" },
    before_hash: "a".repeat(64),
    after_hash: "b".repeat(64),
    prev_hash: "0".repeat(64),
    hash: "c".repeat(64),
    created_at: NOW,
    ...overrides,
  };
}

function makeHarness(audit = new FakeAuditService()) {
  const app = createApp({
    auth: new FakeAuthService(),
    artifacts: new ArtifactStore({ root: artifactsRoot }),
    instances: instancesStub,
    capture: captureStub,
    audit,
  });
  return {
    app,
    audit,
    memberHeaders: { cookie: `kintsugi_session=${TOKEN_MEMBER}` },
    ownerHeaders: { cookie: `kintsugi_session=${TOKEN_OWNER}` },
    tenantBHeaders: { cookie: `kintsugi_session=${TOKEN_B}` },
  };
}

describe("audit routes", () => {
  it("requires an authenticated session for list and verify", async () => {
    const { app, audit } = makeHarness();
    const list = await app.request("/api/audit");
    expect(list.status).toBe(401);
    const verify = await app.request("/api/audit/verify");
    expect(verify.status).toBe(401);
    expect(audit.calls).toEqual([]);
  });

  it("lists serialized tenant events newest-first with created_at and timestamp", async () => {
    const { app, audit, memberHeaders } = makeHarness();
    const first = auditEvent({ id: EVENT_A, created_at: NOW });
    const second = auditEvent({
      id: "00000000-0000-4000-8000-0000000000a2",
      created_at: "2026-03-05T10:01:00.000Z",
      action: "approval_approved",
      payload: { action: "approve" },
    });
    audit.eventsByTenant.set(TENANT_A, [second, first]);
    const response = await app.request("/api/audit", {
      headers: memberHeaders,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    const events = body.events as Array<Record<string, unknown>>;
    expect(events.map((entry) => entry.id)).toEqual([
      "00000000-0000-4000-8000-0000000000a2",
      EVENT_A,
    ]);
    expect(events[1]).toEqual({
      id: EVENT_A,
      tenant_id: TENANT_A,
      actor: "owner-1",
      action: "status_transition",
      target: "patch-1",
      payload: { patch_id: "patch-1", action: "publish", to: "published" },
      before_hash: "a".repeat(64),
      after_hash: "b".repeat(64),
      prev_hash: "0".repeat(64),
      hash: "c".repeat(64),
      created_at: NOW,
      timestamp: NOW,
    });
    expect(body.audit_events).toEqual(events);
    expect(audit.calls).toEqual([{ method: "list", tenantId: TENANT_A }]);
  });

  it("scopes list results to the caller tenant for owners and members", async () => {
    const { app, audit, memberHeaders, tenantBHeaders } = makeHarness();
    audit.eventsByTenant.set(TENANT_A, [auditEvent()]);
    audit.eventsByTenant.set(TENANT_B, [
      auditEvent({ id: EVENT_B, tenant_id: TENANT_B }),
    ]);
    const tenantA = await app.request("/api/audit", {
      headers: memberHeaders,
    });
    const tenantB = await app.request("/api/audit", {
      headers: tenantBHeaders,
    });
    const eventsA = ((await tenantA.json()) as { events: Array<Record<string, unknown>> })
      .events;
    const eventsB = ((await tenantB.json()) as { events: Array<Record<string, unknown>> })
      .events;
    expect(eventsA.map((entry) => entry.id)).toEqual([EVENT_A]);
    expect(eventsB.map((entry) => entry.id)).toEqual([EVENT_B]);
    expect(eventsA.every((entry) => entry.tenant_id === TENANT_A)).toBe(true);
    expect(eventsB.every((entry) => entry.tenant_id === TENANT_B)).toBe(true);
  });

  it("returns exactly {valid:true} for an intact chain", async () => {
    const { app, audit, memberHeaders } = makeHarness();
    audit.verifyByTenant.set(TENANT_A, { valid: true });
    const response = await app.request("/api/audit/verify", {
      headers: memberHeaders,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe('{"valid":true}');
    expect(audit.calls).toEqual([{ method: "verify", tenantId: TENANT_A }]);
  });

  it("returns exactly {valid:false,first_broken_id} for a broken chain", async () => {
    const { app, audit, ownerHeaders } = makeHarness();
    audit.verifyByTenant.set(TENANT_A, {
      valid: false,
      first_broken_id: EVENT_A,
    });
    const response = await app.request("/api/audit/verify", {
      headers: ownerHeaders,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      `{"valid":false,"first_broken_id":"${EVENT_A}"}`,
    );
  });

  it("verifies the caller tenant chain, not another tenant's", async () => {
    const { app, audit, tenantBHeaders } = makeHarness();
    audit.verifyByTenant.set(TENANT_A, { valid: true });
    audit.verifyByTenant.set(TENANT_B, {
      valid: false,
      first_broken_id: EVENT_B,
    });
    const response = await app.request("/api/audit/verify", {
      headers: tenantBHeaders,
    });
    expect(await response.text()).toBe(
      `{"valid":false,"first_broken_id":"${EVENT_B}"}`,
    );
    expect(audit.calls).toEqual([{ method: "verify", tenantId: TENANT_B }]);
  });
});
