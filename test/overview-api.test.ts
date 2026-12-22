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
import type {
  OverviewData,
  OverviewQuery,
  OverviewService,
} from "../apps/server/src/overview/index.js";

/**
 * Overview route contract (issue #412): 401 without a session, authenticated
 * tenant-scoped JSON shape/aliases, instance query forwarding and 400 on a
 * malformed id, tenant delegation, no-store, and GET-only routing.
 */

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TOKEN_MEMBER = "overview-member";
const TOKEN_B = "overview-tenant-b";
const NOW = "2026-04-15T12:00:00.000Z";
const INSTANCE_A = "33333333-3333-4333-8333-333333333331";
const UNKNOWN_INSTANCE = "99999999-9999-4999-8999-999999999999";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-overview-api-"));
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

function overviewFor(
  tenantId: string,
  instanceId: string | null,
): OverviewData {
  if (tenantId === TENANT_B) {
    return {
      generatedAt: NOW,
      instanceId,
      counters: {
        failures24h: 0,
        failures7d: 1,
        fixReady: 0,
        replayPassed: 0,
        replayTotal: 0,
        verified: 0,
        mttrMinutes: 0,
        mttrMs: null,
      },
      topWorkflows: [
        { workflowId: "wf-beta", name: "Beta Only", failures: 1 },
      ],
      recent: [
        {
          id: "failure-b",
          instanceId: null,
          workflowId: "wf-beta",
          workflowName: "Beta Only",
          status: "new",
          errorMessage: "Beta failed",
          createdAt: "2026-04-14T10:00:00.000Z",
          updatedAt: "2026-04-14T10:05:00.000Z",
        },
      ],
      inbox: [],
      instances: [],
    };
  }
  if (instanceId === UNKNOWN_INSTANCE) {
    return {
      generatedAt: NOW,
      instanceId,
      counters: {
        failures24h: 0,
        failures7d: 0,
        fixReady: 0,
        replayPassed: 0,
        replayTotal: 0,
        verified: 0,
        mttrMinutes: 0,
        mttrMs: null,
      },
      topWorkflows: [],
      recent: [],
      inbox: [],
      instances: [
        {
          id: INSTANCE_A,
          label: "Production n8n",
          status: "active",
          healthStatus: "healthy",
        },
      ],
    };
  }
  return {
    generatedAt: NOW,
    instanceId,
    counters: {
      failures24h: 2,
      failures7d: 3,
      fixReady: 1,
      replayPassed: 2,
      replayTotal: 3,
      verified: 1,
      mttrMinutes: 14,
      mttrMs: 840_000,
    },
    topWorkflows: [
      { workflowId: "wf-alpha", name: "Alpha Sync", failures: 2 },
      { workflowId: "wf-gamma", name: "Gamma", failures: 1 },
    ],
    recent: [
      {
        id: "failure-a",
        instanceId: INSTANCE_A,
        workflowId: "wf-alpha",
        workflowName: "Alpha Sync",
        status: "patched",
        errorMessage: "HTTP 429",
        createdAt: "2026-04-15T10:00:00.000Z",
        updatedAt: "2026-04-15T10:05:00.000Z",
      },
    ],
    inbox: [
      {
        id: "failure-a",
        instanceId: INSTANCE_A,
        workflowId: "wf-alpha",
        workflowName: "Alpha Sync",
        status: "patched",
        errorMessage: "HTTP 429",
        createdAt: "2026-04-15T10:00:00.000Z",
        updatedAt: "2026-04-15T10:05:00.000Z",
      },
    ],
    instances: [
      {
        id: INSTANCE_A,
        label: "Production n8n",
        status: "active",
        healthStatus: "healthy",
      },
    ],
  };
}

class FakeOverviewService implements OverviewService {
  readonly calls: Array<{ tenantId: string; query: OverviewQuery }> = [];

  async get(tenantId: string, query: OverviewQuery = {}) {
    this.calls.push({ tenantId, query });
    const raw = query.instance ?? query.instance_id;
    const requested = typeof raw === "string" ? raw.trim() : "";
    if (requested !== "" && !UUID_PATTERN.test(requested)) {
      return { ok: false as const, error: "invalid_request" as const };
    }
    return {
      ok: true as const,
      overview: overviewFor(tenantId, requested === "" ? null : requested),
    };
  }
}

function makeHarness(overview: OverviewService = new FakeOverviewService()) {
  const app = createApp({
    auth: new FakeAuthService(),
    artifacts: new ArtifactStore({ root: artifactsRoot }),
    instances: instancesStub,
    capture: captureStub,
    overview,
  });
  return {
    app,
    overview,
    memberHeaders: { cookie: `kintsugi_session=${TOKEN_MEMBER}` },
    tenantBHeaders: { cookie: `kintsugi_session=${TOKEN_B}` },
  };
}

describe("overview route", () => {
  it("requires an authenticated session", async () => {
    const { app, overview } = makeHarness();
    const response = await app.request("/api/overview");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect((overview as FakeOverviewService).calls).toEqual([]);
  });

  it("returns the tenant overview with snake_case fields, aliases, and no-store", async () => {
    const { app, overview, memberHeaders } = makeHarness();
    const response = await app.request("/api/overview", {
      headers: memberHeaders,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      generated_at: NOW,
      generatedAt: NOW,
      instance_id: null,
      failures_24h: 2,
      failures_7d: 3,
      fix_ready: 1,
      replay_passed: 2,
      replay_total: 3,
      verified: 1,
      mttr_minutes: 14,
      mttr_ms: 840_000,
    });
    expect(body.counters).toEqual({
      failures_24h: 2,
      failures24h: 2,
      failures_7d: 3,
      failures7d: 3,
      fix_ready: 1,
      fixReady: 1,
      replay_passed: 2,
      replayPassed: 2,
      replay_total: 3,
      replayTotal: 3,
      verified: 1,
      mttr_minutes: 14,
      mttrMinutes: 14,
      mttr_ms: 840_000,
      mttrMs: 840_000,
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
        workflow_id: "wf-gamma",
        workflowId: "wf-gamma",
        name: "Gamma",
        failures: 1,
        count: 1,
      },
    ]);
    expect(body.recent).toEqual([
      {
        id: "failure-a",
        instance_id: INSTANCE_A,
        instanceId: INSTANCE_A,
        workflow_id: "wf-alpha",
        workflowId: "wf-alpha",
        workflow_name: "Alpha Sync",
        workflowName: "Alpha Sync",
        status: "patched",
        error_message: "HTTP 429",
        errorMessage: "HTTP 429",
        created_at: "2026-04-15T10:00:00.000Z",
        createdAt: "2026-04-15T10:00:00.000Z",
        updated_at: "2026-04-15T10:05:00.000Z",
        updatedAt: "2026-04-15T10:05:00.000Z",
      },
    ]);
    expect(body.inbox).toHaveLength(1);
    expect(body.instances).toEqual([
      {
        id: INSTANCE_A,
        label: "Production n8n",
        name: "Production n8n",
        status: "active",
        health_status: "healthy",
        healthStatus: "healthy",
      },
    ]);
    expect((overview as FakeOverviewService).calls).toEqual([
      { tenantId: TENANT_A, query: {} },
    ]);
  });

  it("forwards instance and instance_id queries and rejects malformed ids", async () => {
    const { app, overview, memberHeaders } = makeHarness();
    const first = await app.request(`/api/overview?instance=${INSTANCE_A}`, {
      headers: memberHeaders,
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as Record<string, unknown>;
    expect(firstBody.instance_id).toBe(INSTANCE_A);

    const second = await app.request(
      `/api/overview?instance_id=${UNKNOWN_INSTANCE}`,
      { headers: memberHeaders },
    );
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as Record<string, unknown>;
    expect(secondBody.recent).toEqual([]);
    expect(secondBody.instance_id).toBe(UNKNOWN_INSTANCE);

    const invalid = await app.request("/api/overview?instance=not-a-uuid", {
      headers: memberHeaders,
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid_request" });

    expect((overview as FakeOverviewService).calls).toEqual([
      { tenantId: TENANT_A, query: { instance: INSTANCE_A } },
      { tenantId: TENANT_A, query: { instance_id: UNKNOWN_INSTANCE } },
      { tenantId: TENANT_A, query: { instance: "not-a-uuid" } },
    ]);
  });

  it("scopes results to the caller tenant for members and owners", async () => {
    const { app, overview, memberHeaders, tenantBHeaders } = makeHarness();
    const tenantA = await app.request("/api/overview", {
      headers: memberHeaders,
    });
    const tenantB = await app.request("/api/overview", {
      headers: tenantBHeaders,
    });
    const bodyA = (await tenantA.json()) as Record<string, unknown>;
    const bodyB = (await tenantB.json()) as Record<string, unknown>;
    expect(bodyA.instances).toHaveLength(1);
    expect(bodyB.instances).toEqual([]);
    expect(JSON.stringify(bodyA)).not.toContain("Beta Only");
    expect(JSON.stringify(bodyB)).not.toContain("Alpha Sync");
    expect((overview as FakeOverviewService).calls).toEqual([
      { tenantId: TENANT_A, query: {} },
      { tenantId: TENANT_B, query: {} },
    ]);
  });

  it("is GET-only and falls through to the JSON 404 for other methods", async () => {
    const { app, memberHeaders } = makeHarness();
    const response = await app.request("/api/overview", {
      method: "POST",
      headers: memberHeaders,
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});
