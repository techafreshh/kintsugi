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
  buildTestFailurePayload,
  createTestFailureService,
  TEST_FAILURE_MARKER_KEY,
  TEST_FAILURE_MESSAGE,
  TEST_FAILURE_WORKFLOW_ID,
  type CaptureArtifactInput,
  type CaptureArtifactWriter,
  type CaptureClaim,
  type CaptureClaimAudit,
  type CaptureClaimInput,
  type CaptureEnqueuer,
  type CaptureJob,
  type CaptureRepository,
  type TestFailureInstance,
} from "../apps/server/src/capture/index.js";
import type {
  CreateInstanceInput,
  CreateInstanceResult,
  HookAuthResult,
  InstanceRecord,
  InstanceService,
  RotateKeyInput,
  RotateKeyResult,
} from "../apps/server/src/instances/service.js";

/**
 * Issue #107 test-failure intake contract: shared intake seam behavior,
 * synthetic Error Trigger payload, active-instance rule, unique execution ids,
 * enqueue compensation, and route 401/404/409/200 mapping.
 */

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_INSTANCE_ID = "44444444-4444-4444-8444-444444444444";
const TOKEN = "session-token-test-failure";
const EXEC_ID = "exec-uuid-1";
const FAILURE_ID = "55555555-5555-4555-8555-555555555555";

class MemoryRepository implements CaptureRepository {
  claims: CaptureClaimInput[] = [];
  audits: Array<{ tenantId: string; audit: CaptureClaimAudit }> = [];
  deleted: string[] = [];
  existing = new Map<string, string>();
  failDelete = false;

  async claim(input: CaptureClaimInput): Promise<CaptureClaim> {
    this.claims.push(input);
    const key = `${input.instanceId}:${input.executionId}`;
    const existing = this.existing.get(key);
    if (existing !== undefined) {
      return { created: false, failureId: existing };
    }
    this.existing.set(key, input.failureId);
    return { created: true, failureId: input.failureId };
  }

  async recordClaimAudit(
    tenantId: string,
    audit: CaptureClaimAudit,
  ): Promise<void> {
    this.audits.push({ tenantId, audit });
  }

  async deleteFailure(tenantId: string, failureId: string): Promise<void> {
    if (this.failDelete) throw new Error("delete failed");
    this.deleted.push(`${tenantId}:${failureId}`);
    for (const [key, value] of this.existing) {
      if (value === failureId) this.existing.delete(key);
    }
  }
}

class MemoryArtifacts implements CaptureArtifactWriter {
  stored: CaptureArtifactInput[] = [];
  deleted: string[] = [];
  failStore = false;
  failDelete = false;

  store(input: CaptureArtifactInput): unknown {
    if (this.failStore) throw new Error("store failed");
    this.stored.push({ ...input });
    return { key: `tenant/${input.tenantId}/${input.id}` };
  }

  delete(tenantId: string, id: string): unknown {
    this.deleted.push(`${tenantId}:${id}`);
    if (this.failDelete) throw new Error("artifact delete failed");
    return true;
  }
}

class MemoryEnqueuer implements CaptureEnqueuer {
  jobs: CaptureJob[] = [];
  fail = false;

  async enqueue(job: CaptureJob): Promise<unknown> {
    if (this.fail) throw new Error("enqueue failed");
    this.jobs.push(job);
    return job.failureId;
  }
}

function makeDomain(instance: TestFailureInstance | null = {
  id: INSTANCE_ID,
  tenantId: TENANT_A,
  status: "active",
}) {
  const repository = new MemoryRepository();
  const artifacts = new MemoryArtifacts();
  const enqueuer = new MemoryEnqueuer();
  const resolved: Array<{ tenantId: string; instanceId: string }> = [];
  let ids = 0;
  const fixedNow = new Date("2026-04-01T10:00:00.000Z");
  const service = createTestFailureService({
    resolveInstance: async (tenantId, instanceId) => {
      resolved.push({ tenantId, instanceId });
      return instance;
    },
    repository,
    artifacts,
    enqueue: enqueuer,
    generateId: () => {
      ids += 1;
      return ids === 1 ? EXEC_ID : FAILURE_ID;
    },
    now: () => fixedNow,
  });
  return { service, repository, artifacts, enqueuer, resolved };
}

describe("buildTestFailurePayload", () => {
  it("builds a marked Error Trigger payload with an embedded workflow and failed HTTP 429 execution", () => {
    const payload = buildTestFailurePayload(
      "kintsugi-test-abc",
      new Date("2026-04-01T10:00:00.000Z"),
    );
    expect(payload).toMatchObject({
      [TEST_FAILURE_MARKER_KEY]: true,
      execution_id: "kintsugi-test-abc",
      workflow_id: TEST_FAILURE_WORKFLOW_ID,
      error_message: TEST_FAILURE_MESSAGE,
      execution: {
        id: "kintsugi-test-abc",
        workflowId: TEST_FAILURE_WORKFLOW_ID,
        error: { message: TEST_FAILURE_MESSAGE },
        status: "error",
        mode: "trigger",
        finished: true,
        startedAt: "2026-04-01T10:00:00.000Z",
        stoppedAt: "2026-04-01T10:00:00.000Z",
      },
      workflow: {
        id: TEST_FAILURE_WORKFLOW_ID,
        nodes: [
          { name: "Kintsugi Test Trigger", type: "n8n-nodes-base.manualTrigger" },
          { name: "HTTP Request", type: "n8n-nodes-base.httpRequest" },
        ],
      },
      triggered_at: "2026-04-01T10:00:00.000Z",
    });
    const execution = payload.execution as Record<string, unknown>;
    const resultData = (execution.data as Record<string, unknown>)
      .resultData as Record<string, unknown>;
    const runData = resultData.runData as Record<string, unknown[]>;
    const httpEntry = runData["HTTP Request"]?.[0] as Record<string, unknown>;
    expect(httpEntry.error).toEqual({
      message: "Request failed with status code 429",
    });
    const httpMain = (httpEntry.data as Record<string, unknown>).main as unknown[][];
    expect((httpMain[0]?.[0] as Record<string, unknown>).json).toEqual({
      statusCode: 429,
      error: "Too Many Requests",
      message: "Rate limit exceeded",
    });
  });
});

describe("createTestFailureService", () => {
  it("creates a synthetic failure for an active instance through capture intake", async () => {
    const { service, repository, artifacts, enqueuer, resolved } = makeDomain();
    const result = await service.create(TENANT_A, INSTANCE_ID);
    expect(result).toEqual({ status: "ok", failureId: FAILURE_ID, created: true });
    expect(resolved).toEqual([{ tenantId: TENANT_A, instanceId: INSTANCE_ID }]);

    expect(repository.claims).toHaveLength(1);
    const claim = repository.claims[0];
    expect(claim).toMatchObject({
      failureId: FAILURE_ID,
      tenantId: TENANT_A,
      instanceId: INSTANCE_ID,
      executionId: `kintsugi-test-${EXEC_ID}`,
      artifactKey: `tenant/${TENANT_A}/${FAILURE_ID}`,
      workflowId: TEST_FAILURE_WORKFLOW_ID,
      errorMessage: TEST_FAILURE_MESSAGE,
    });
    expect(claim.payload).toMatchObject({
      [TEST_FAILURE_MARKER_KEY]: true,
      execution_id: `kintsugi-test-${EXEC_ID}`,
      workflow_id: TEST_FAILURE_WORKFLOW_ID,
      execution: { id: `kintsugi-test-${EXEC_ID}`, status: "error" },
      workflow: { id: TEST_FAILURE_WORKFLOW_ID },
    });
    expect(repository.audits).toEqual([
      {
        tenantId: TENANT_A,
        audit: {
          actor: "api",
          action: "test_failure_created",
          payload: {
            failure_id: FAILURE_ID,
            instance_id: INSTANCE_ID,
            execution_id: `kintsugi-test-${EXEC_ID}`,
            workflow_id: TEST_FAILURE_WORKFLOW_ID,
            synthetic: true,
            action: "create_test_failure",
            event: "test_failure_created",
            stage: "capture",
            actor: "api",
          },
        },
      },
    ]);

    expect(artifacts.stored).toHaveLength(1);
    expect(artifacts.stored[0]).toMatchObject({
      tenantId: TENANT_A,
      id: FAILURE_ID,
      contentType: "application/json",
    });
    expect(JSON.parse(artifacts.stored[0].data)).toMatchObject({
      [TEST_FAILURE_MARKER_KEY]: true,
      execution_id: `kintsugi-test-${EXEC_ID}`,
      error_message: TEST_FAILURE_MESSAGE,
      workflow: { id: TEST_FAILURE_WORKFLOW_ID },
      execution: { id: `kintsugi-test-${EXEC_ID}`, status: "error" },
    });

    expect(enqueuer.jobs).toEqual([
      {
        failureId: FAILURE_ID,
        tenantId: TENANT_A,
        instanceId: INSTANCE_ID,
        executionId: `kintsugi-test-${EXEC_ID}`,
        artifactId: FAILURE_ID,
        artifactKey: `tenant/${TENANT_A}/${FAILURE_ID}`,
        workflowId: TEST_FAILURE_WORKFLOW_ID,
      },
    ]);
  });

  it("forwards an explicit actor into the claim audit metadata", async () => {
    const { service, repository } = makeDomain();
    const result = await service.create(TENANT_A, INSTANCE_ID, USER_A);
    expect(result).toEqual({
      status: "ok",
      failureId: FAILURE_ID,
      created: true,
    });
    expect(repository.audits[0]).toMatchObject({
      tenantId: TENANT_A,
      audit: {
        actor: USER_A,
        action: "test_failure_created",
        payload: {
          failure_id: FAILURE_ID,
          instance_id: INSTANCE_ID,
          actor: USER_A,
          event: "test_failure_created",
        },
      },
    });
  });

  it("uses a fresh execution id for every request", async () => {
    const repository = new MemoryRepository();
    const artifacts = new MemoryArtifacts();
    const enqueuer = new MemoryEnqueuer();
    let ids = 0;
    const service = createTestFailureService({
      resolveInstance: async () => ({
        id: INSTANCE_ID,
        tenantId: TENANT_A,
        status: "active",
      }),
      repository,
      artifacts,
      enqueue: enqueuer,
      generateId: () => {
        ids += 1;
        return `id-${ids}`;
      },
    });
    const first = await service.create(TENANT_A, INSTANCE_ID);
    const second = await service.create(TENANT_A, INSTANCE_ID);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    const executionIds = repository.claims.map((entry) => entry.executionId);
    expect(executionIds).toEqual(["kintsugi-test-id-1", "kintsugi-test-id-3"]);
    expect(new Set(executionIds).size).toBe(2);
  });

  it("returns not_found when the resolver finds no tenant instance", async () => {
    const { service, repository, artifacts, enqueuer } = makeDomain(null);
    expect(await service.create(TENANT_A, INSTANCE_ID)).toEqual({
      status: "not_found",
    });
    expect(repository.claims).toHaveLength(0);
    expect(repository.audits).toHaveLength(0);
    expect(artifacts.stored).toHaveLength(0);
    expect(enqueuer.jobs).toHaveLength(0);

    const crossTenant = makeDomain({
      id: INSTANCE_ID,
      tenantId: TENANT_B,
      status: "active",
    });
    expect(await crossTenant.service.create(TENANT_A, INSTANCE_ID)).toEqual({
      status: "not_found",
    });
    expect(crossTenant.repository.claims).toHaveLength(0);
    expect(crossTenant.repository.audits).toHaveLength(0);
  });

  it("returns inactive without claiming or enqueueing for disconnected instances", async () => {
    const { service, repository, artifacts, enqueuer } = makeDomain({
      id: INSTANCE_ID,
      tenantId: TENANT_A,
      status: "disconnected",
    });
    expect(await service.create(TENANT_A, INSTANCE_ID)).toEqual({
      status: "inactive",
    });
    expect(repository.claims).toHaveLength(0);
    expect(repository.audits).toHaveLength(0);
    expect(artifacts.stored).toHaveLength(0);
    expect(enqueuer.jobs).toHaveLength(0);
  });

  it("compensates artifact and failure row when enqueue fails without recording an audit", async () => {
    const { service, repository, artifacts, enqueuer } = makeDomain();
    enqueuer.fail = true;
    await expect(service.create(TENANT_A, INSTANCE_ID)).rejects.toThrow(
      "enqueue failed",
    );
    expect(artifacts.deleted).toEqual([`${TENANT_A}:${FAILURE_ID}`]);
    expect(repository.deleted).toEqual([`${TENANT_A}:${FAILURE_ID}`]);
    expect(repository.audits).toHaveLength(0);
  });

  it("compensates artifact and failure row when artifact storage fails without recording an audit", async () => {
    const { service, repository, artifacts } = makeDomain();
    artifacts.failStore = true;
    await expect(service.create(TENANT_A, INSTANCE_ID)).rejects.toThrow(
      "store failed",
    );
    expect(artifacts.deleted).toEqual([`${TENANT_A}:${FAILURE_ID}`]);
    expect(repository.deleted).toEqual([`${TENANT_A}:${FAILURE_ID}`]);
    expect(repository.audits).toHaveLength(0);
  });

  it("preserves the original enqueue error even when compensation cleanup fails", async () => {
    const { service, repository, artifacts, enqueuer } = makeDomain();
    enqueuer.fail = true;
    artifacts.failDelete = true;
    repository.failDelete = true;
    await expect(service.create(TENANT_A, INSTANCE_ID)).rejects.toThrow(
      "enqueue failed",
    );
    expect(artifacts.deleted).toEqual([`${TENANT_A}:${FAILURE_ID}`]);
    expect(repository.deleted).toEqual([]);
    expect(repository.audits).toHaveLength(0);
  });

  it("returns created:false for a duplicate claim without storing or enqueueing", async () => {
    const { service, repository, artifacts, enqueuer } = makeDomain();
    repository.existing.set(
      `${INSTANCE_ID}:kintsugi-test-${EXEC_ID}`,
      "existing-failure",
    );
    expect(await service.create(TENANT_A, INSTANCE_ID)).toEqual({
      status: "ok",
      failureId: "existing-failure",
      created: false,
    });
    expect(artifacts.stored).toHaveLength(0);
    expect(enqueuer.jobs).toHaveLength(0);
    expect(repository.audits).toHaveLength(0);
  });
});

const CONTEXT_A: AuthContext = {
  tenantId: TENANT_A,
  userId: USER_A,
  role: "owner",
};

class FakeAuth implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    return token === TOKEN ? CONTEXT_A : null;
  }

  async logout(_token: string, _tenantId: string): Promise<void> {}
}

class FakeInstances implements InstanceService {
  records: InstanceRecord[] = [];

  private find(tenantId: string, id: string): InstanceRecord | null {
    return (
      this.records.find(
        (record) => record.tenantId === tenantId && record.id === id,
      ) ?? null
    );
  }

  async create(_input: CreateInstanceInput): Promise<CreateInstanceResult> {
    throw new Error("unused");
  }

  async list(tenantId: string): Promise<InstanceRecord[]> {
    return this.records.filter((record) => record.tenantId === tenantId);
  }

  async get(tenantId: string, id: string): Promise<InstanceRecord | null> {
    return this.find(tenantId, id);
  }

  async rotateKey(
    _tenantId: string,
    _id: string,
    _input?: RotateKeyInput,
  ): Promise<RotateKeyResult | null> {
    return null;
  }

  async disconnect(): Promise<InstanceRecord | null> {
    return null;
  }

  async authenticateHook(): Promise<HookAuthResult> {
    return { status: "not_found" };
  }
}

function makeRecord(overrides: Partial<InstanceRecord> = {}): InstanceRecord {
  const createdAt = new Date("2026-01-02T03:04:05.000Z");
  return {
    id: INSTANCE_ID,
    tenantId: TENANT_A,
    label: "Ops n8n",
    baseUrl: "https://n8n.example.test",
    status: "active",
    apiKeyEncrypted: "ciphertext",
    encryptionKeyId: "kid",
    webhookTokenHash: "token-hash",
    webhookSecretHash: "secret-hash",
    deploymentType: "self_hosted",
    scopes: ["workflow:read"],
    healthStatus: "healthy",
    lastCheckedAt: createdAt,
    disconnectedAt: null,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

function makeRouteApp(records: InstanceRecord[]) {
  const instances = new FakeInstances();
  instances.records = records;
  const repository = new MemoryRepository();
  const artifacts = new MemoryArtifacts();
  const enqueuer = new MemoryEnqueuer();
  let ids = 0;
  const testFailure = createTestFailureService({
    resolveInstance: (tenantId, id) => instances.get(tenantId, id),
    repository,
    artifacts,
    enqueue: enqueuer,
    generateId: () => {
      ids += 1;
      return ids === 1 ? EXEC_ID : FAILURE_ID;
    },
  });
  const app = createApp({
    auth: new FakeAuth(),
    instances,
    testFailure,
    capture: {
      maxPayloadBytes: 1024,
      capture: async () => ({ status: "not_found" as const }),
    },
  });
  return { app, repository, artifacts, enqueuer };
}

function cookie(): Record<string, string> {
  return { cookie: `kintsugi_session=${TOKEN}` };
}

describe("POST /api/instances/:id/test-failure", () => {
  it("requires an authenticated session and returns 401 JSON with CSP", async () => {
    const { app, repository } = makeRouteApp([makeRecord()]);
    const res = await app.request(`/api/instances/${INSTANCE_ID}/test-failure`, {
      method: "POST",
    });
    expect(res.status).toBe(401);
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(repository.claims).toHaveLength(0);
  });

  it("returns 200 {ok, failure_id, created} for an active instance", async () => {
    const { app, repository, artifacts, enqueuer } = makeRouteApp([makeRecord()]);
    const res = await app.request(`/api/instances/${INSTANCE_ID}/test-failure`, {
      method: "POST",
      headers: cookie(),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(await res.json()).toEqual({
      ok: true,
      failure_id: FAILURE_ID,
      created: true,
    });
    expect(repository.claims[0]).toMatchObject({
      tenantId: TENANT_A,
      instanceId: INSTANCE_ID,
      executionId: `kintsugi-test-${EXEC_ID}`,
    });
    expect(repository.audits).toEqual([
      {
        tenantId: TENANT_A,
        audit: {
          actor: USER_A,
          action: "test_failure_created",
          payload: {
            failure_id: FAILURE_ID,
            instance_id: INSTANCE_ID,
            execution_id: `kintsugi-test-${EXEC_ID}`,
            workflow_id: TEST_FAILURE_WORKFLOW_ID,
            synthetic: true,
            action: "create_test_failure",
            event: "test_failure_created",
            stage: "capture",
            actor: USER_A,
          },
        },
      },
    ]);
    expect(artifacts.stored).toHaveLength(1);
    expect(JSON.parse(artifacts.stored[0].data)).toMatchObject({
      [TEST_FAILURE_MARKER_KEY]: true,
      workflow: { id: TEST_FAILURE_WORKFLOW_ID },
      execution: { status: "error" },
    });
    expect(enqueuer.jobs).toHaveLength(1);
  });

  it("returns 409 instance_inactive for disconnected instances", async () => {
    const { app, repository } = makeRouteApp([
      makeRecord({ status: "disconnected" }),
    ]);
    const res = await app.request(`/api/instances/${INSTANCE_ID}/test-failure`, {
      method: "POST",
      headers: cookie(),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "instance_inactive" });
    expect(repository.claims).toHaveLength(0);
  });

  it("returns 404 JSON for malformed, unknown, and cross-tenant ids", async () => {
    const { app } = makeRouteApp([
      makeRecord(),
      makeRecord({ id: OTHER_INSTANCE_ID, tenantId: TENANT_B }),
    ]);
    for (const id of ["not-a-uuid", "123", OTHER_INSTANCE_ID]) {
      const res = await app.request(`/api/instances/${id}/test-failure`, {
        method: "POST",
        headers: cookie(),
      });
      expect(res.status, id).toBe(404);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(await res.json()).toEqual({ error: "not_found" });
    }
  });
});
