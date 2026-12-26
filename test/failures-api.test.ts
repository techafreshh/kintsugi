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
import {
  createFailureService,
  type FailureAuditEvent,
  type FailureDetailData,
  type FailureListFilters,
  type FailureListRow,
  type FailureRecord,
  type FailureRepository,
  type StatusTransitionInput,
  type StatusTransitionResult,
} from "../apps/server/src/failures/index.js";
import type {
  HookAuthResult,
  InstanceService,
} from "../apps/server/src/instances/service.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const FAILURE_NEW = "44444444-4444-4444-8444-444444444444";
const FAILURE_DISMISSED = "55555555-5555-4555-8555-555555555555";
const FAILURE_VERIFIED = "66666666-6666-4666-8666-666666666666";
const FAILURE_TENANT_B = "77777777-7777-4777-8777-777777777777";
const FAILURE_REPLAY_FAILED = "12121212-1212-4121-8121-121212121212";
const FAILURE_PATCHED = "13131313-1313-4131-8131-131313131313";
const FAILURE_VERIFYING = "14141414-1414-4144-8144-141414141414";
const FAILURE_REJECTED = "15151515-1515-4151-8151-151515151515";
const FAILURE_FAILED = "16161616-1616-4161-8161-161616161616";
const DIAGNOSIS_ID = "88888888-8888-4888-8888-888888888888";
const PATCH_ID = "99999999-9999-4999-8999-999999999999";
const REPLAY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TOKEN_A = "failures-session-a";
const TOKEN_B = "failures-session-b";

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

function failureRecord(overrides: Partial<FailureDetailData> = {}): FailureDetailData {
  const base: FailureRecord = {
    id: FAILURE_NEW,
    tenantId: TENANT_A,
    instanceId: INSTANCE_ID,
    instanceLabel: "Walk n8n Cloud",
    workflowId: "wf-1",
    executionId: "exec-1",
    status: "new",
    artifactKey: `tenant/${TENANT_A}/${FAILURE_NEW}`,
    payloadObjectKey: null,
    timeline,
    timelineObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    errorMessage: "request timed out",
    payload: { lastNodeExecuted: "HTTP Request", failure_class: "TimeoutError" },
    captureCompletedAt: null,
    createdAt: "2026-01-02T03:04:05.000Z",
    updatedAt: "2026-01-02T03:04:06.000Z",
  };
  return {
    ...base,
    ...overrides,
    diagnosis: overrides.diagnosis ?? null,
    patches: overrides.patches ?? [],
    replays: overrides.replays ?? [],
    auditEvents: overrides.auditEvents ?? [],
  };
}

function withoutExtras(detail: FailureDetailData): FailureRecord {
  const { diagnosis, patches, replays, auditEvents, ...record } = detail;
  void diagnosis;
  void patches;
  void replays;
  void auditEvents;
  return record;
}

class MemoryFailureRepository implements FailureRepository {
  readonly records = new Map<string, FailureDetailData>();
  readonly transitions: StatusTransitionInput[] = [];
  private nextAudit = 1;

  add(detail: FailureDetailData): FailureDetailData {
    this.records.set(detail.id, detail);
    return detail;
  }

  async list(tenantId: string, filters: FailureListFilters): Promise<FailureListRow[]> {
    return [...this.records.values()]
      .filter((record) => record.tenantId === tenantId)
      .filter(
        (record) =>
          filters.statuses === null ||
          filters.statuses.some((status) => status === record.status),
      )
      .filter(
        (record) => filters.instanceId === null || record.instanceId === filters.instanceId,
      )
      .filter(
        (record) => filters.workflowId === null || record.workflowId === filters.workflowId,
      )
      .filter(
        (record) =>
          filters.from === null ||
          Date.parse(record.createdAt) >= Date.parse(filters.from),
      )
      .filter(
        (record) =>
          filters.to === null || Date.parse(record.createdAt) <= Date.parse(filters.to),
      )
      .map((record) => ({
        ...withoutExtras(record),
        latestDiagnosisClass: record.diagnosis?.failureClass ?? null,
      }));
  }

  async findDetail(
    tenantId: string,
    failureId: string,
  ): Promise<FailureDetailData | null> {
    const record = this.records.get(failureId);
    if (record === undefined || record.tenantId !== tenantId) return null;
    return record;
  }

  async applyStatusTransition(
    input: StatusTransitionInput,
  ): Promise<StatusTransitionResult> {
    this.transitions.push(input);
    const current = this.records.get(input.failureId);
    if (current === undefined || current.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    const at = `2026-02-0${this.nextAudit}T00:00:00.000Z`;
    this.nextAudit += 1;
    const event: FailureAuditEvent = {
      id: `cccccccc-cccc-4ccc-8ccc-cccccccccc0${this.nextAudit}`,
      tenantId: input.tenantId,
      actor: "api",
      action: "status_transition",
      payload: {
        failure_id: input.failureId,
        from: current.status,
        to: input.nextStatus,
        stage: input.stage,
      },
      createdAt: at,
    };
    const updated: FailureDetailData = {
      ...current,
      status: input.nextStatus,
      updatedAt: at,
      auditEvents: [event, ...current.auditEvents],
    };
    this.records.set(input.failureId, updated);
    return { status: "ok", failure: updated };
  }
}

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_A) return { tenantId: TENANT_A, userId: USER_A, role: "owner" };
    if (token === TOKEN_B) {
      return { tenantId: TENANT_B, userId: USER_A, role: "owner" };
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

const root = mkdtempSync(join(tmpdir(), "kintsugi-failures-api-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeHarness() {
  const repository = new MemoryFailureRepository();
  const app = createApp({
    auth: new FakeAuthService(),
    artifacts: new ArtifactStore({ root }),
    instances: instancesStub,
    capture: captureStub,
    failures: createFailureService({ repository }),
  });
  const headersA = { cookie: `kintsugi_session=${TOKEN_A}` };
  const headersB = { cookie: `kintsugi_session=${TOKEN_B}` };
  return { app, repository, headersA, headersB };
}

describe("failure list routes", () => {
  it("requires a session and returns tenant-scoped failures with fingerprints", async () => {
    const { app, repository, headersA } = makeHarness();
    repository.add(failureRecord());
    repository.add(
      failureRecord({
        id: FAILURE_DISMISSED,
        status: "dismissed",
        createdAt: "2026-01-05T00:00:00.000Z",
      }),
    );
    repository.add(
      failureRecord({
        id: FAILURE_TENANT_B,
        tenantId: TENANT_B,
        status: "dismissed",
      }),
    );

    const unauthorized = await app.request("/api/failures");
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toEqual({ error: "unauthorized" });

    const response = await app.request("/api/failures", { headers: headersA });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(Array.isArray(body.failures)).toBe(true);
    expect(body.failures.map((failure) => failure.id).sort()).toEqual(
      [FAILURE_NEW, FAILURE_DISMISSED].sort(),
    );
    expect(body.failures[0]?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    const labelled = body.failures.find(
      (failure) => failure.id === FAILURE_NEW,
    );
    expect(labelled?.instance_label).toBe("Walk n8n Cloud");
  });

  it("serializes instance_label as null for unlinked failures on list and detail", async () => {
    const { app, repository, headersA } = makeHarness();
    repository.add(
      failureRecord({
        id: FAILURE_DISMISSED,
        status: "dismissed",
        instanceId: null,
        instanceLabel: null,
      }),
    );

    const list = await app.request("/api/failures", { headers: headersA });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(listBody.failures[0]?.instance_label).toBeNull();

    const detail = await app.request(`/api/failures/${FAILURE_DISMISSED}`, {
      headers: headersA,
    });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody.instance_label).toBeNull();
  });

  it("filters by status, instance, workflow, and date range", async () => {
    const { app, repository, headersA } = makeHarness();
    repository.add(failureRecord({ id: FAILURE_NEW, status: "new" }));
    repository.add(
      failureRecord({
        id: FAILURE_DISMISSED,
        status: "dismissed",
        workflowId: "wf-2",
        createdAt: "2026-01-05T00:00:00.000Z",
      }),
    );
    repository.add(
      failureRecord({ id: FAILURE_REPLAY_FAILED, status: "replay_failed" }),
    );
    repository.add(failureRecord({ id: FAILURE_PATCHED, status: "patched" }));
    repository.add(failureRecord({ id: FAILURE_VERIFYING, status: "verifying" }));

    const replayFailed = await app.request("/api/failures?status=replay_failed", {
      headers: headersA,
    });
    expect(replayFailed.status).toBe(200);
    const replayFailedBody = (await replayFailed.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(replayFailedBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_REPLAY_FAILED,
    ]);

    const replayFailedAlias = await app.request(
      "/api/failures?status=replayFailed",
      { headers: headersA },
    );
    expect(replayFailedAlias.status).toBe(200);
    const replayFailedAliasBody = (await replayFailedAlias.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(replayFailedAliasBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_REPLAY_FAILED,
    ]);

    const dismissed = await app.request("/api/failures?status=dismissed", {
      headers: headersA,
    });
    expect(dismissed.status).toBe(200);
    const dismissedBody = (await dismissed.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(dismissedBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_DISMISSED,
    ]);

    const patchReady = await app.request("/api/failures?status=patch_ready", {
      headers: headersA,
    });
    expect(patchReady.status).toBe(200);
    const patchReadyBody = (await patchReady.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(patchReadyBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_PATCHED,
    ]);
    expect(patchReadyBody.failures[0]?.status).toBe("patched");

    const patchedAlias = await app.request("/api/failures?status=patched", {
      headers: headersA,
    });
    expect(patchedAlias.status).toBe(200);
    const patchedAliasBody = (await patchedAlias.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(patchedAliasBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_PATCHED,
    ]);

    const replaying = await app.request("/api/failures?status=replaying", {
      headers: headersA,
    });
    expect(replaying.status).toBe(200);
    const replayingBody = (await replaying.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(replayingBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_VERIFYING,
    ]);

    for (const unsupported of ["replay_passed", "publishing"]) {
      const response = await app.request(
        `/api/failures?status=${unsupported}`,
        { headers: headersA },
      );
      expect(response.status, unsupported).toBe(200);
      expect(await response.json(), unsupported).toEqual({ failures: [] });
    }

    const filtered = await app.request(
      `/api/failures?instance=${INSTANCE_ID}&workflow=wf-2&from=2026-01-05&to=2026-01-05`,
      { headers: headersA },
    );
    expect(filtered.status).toBe(200);
    const filteredBody = (await filtered.json()) as {
      failures: Array<Record<string, unknown>>;
    };
    expect(filteredBody.failures.map((failure) => failure.id)).toEqual([
      FAILURE_DISMISSED,
    ]);

    const invalidDate = await app.request("/api/failures?from=not-a-date", {
      headers: headersA,
    });
    expect(invalidDate.status).toBe(400);
    expect(await invalidDate.json()).toEqual({ error: "invalid_request" });

    const unknownStatus = await app.request("/api/failures?status=bogus", {
      headers: headersA,
    });
    expect(unknownStatus.status).toBe(200);
    expect(await unknownStatus.json()).toEqual({ failures: [] });

    const invalidInstance = await app.request("/api/failures?instance=bad-id", {
      headers: headersA,
    });
    expect(invalidInstance.status).toBe(200);
    expect(await invalidInstance.json()).toEqual({ failures: [] });
  });

  it("matches collapsed PRD status filters across persisted statuses", async () => {
    const { app, repository, headersA } = makeHarness();
    const persistedStatuses = [
      "new",
      "received",
      "patched",
      "patching",
      "verifying",
      "verified",
      "replay_failed",
      "failed",
      "awaiting_approval",
      "flagged",
      "published",
      "promoted",
      "rolled_back",
      "reverted",
      "dismissed",
      "rejected",
    ] as const;
    const idByStatus = new Map<string, string>(
      persistedStatuses.map((status) => [status, `status-${status}`]),
    );
    for (const status of persistedStatuses) {
      repository.add(
        failureRecord({ id: idByStatus.get(status)!, status }),
      );
    }

    const idsFor = async (status: string): Promise<string[]> => {
      const response = await app.request(`/api/failures?status=${status}`, {
        headers: headersA,
      });
      expect(response.status, status).toBe(200);
      const body = (await response.json()) as {
        failures: Array<Record<string, unknown>>;
      };
      return body.failures.map((failure) => String(failure.id)).sort();
    };

    const expectGroup = async (
      statuses: readonly string[],
      tokens: readonly string[],
    ): Promise<void> => {
      const expected = statuses
        .map((status) => idByStatus.get(status)!)
        .sort();
      for (const token of tokens) {
        expect(await idsFor(token), token).toEqual(expected);
      }
    };

    await expectGroup(["new", "received"], ["new", "received"]);
    await expectGroup(
      ["patched", "patching"],
      ["patch_ready", "patched", "patching"],
    );
    await expectGroup(["verifying"], ["replaying", "verifying"]);
    await expectGroup(
      ["replay_failed", "failed"],
      ["replay_failed", "replayFailed", "failed"],
    );
    await expectGroup(
      ["awaiting_approval", "flagged"],
      ["awaiting_approval", "awaiting-approval", "flagged"],
    );
    await expectGroup(["published", "promoted"], ["published", "promoted"]);
    await expectGroup(["verified"], ["verified"]);
    await expectGroup(
      ["rolled_back", "reverted"],
      ["rolled_back", "rolledBack", "reverted"],
    );
    await expectGroup(
      ["dismissed", "rejected"],
      ["dismissed", "rejected"],
    );
  });
});

describe("failure detail route", () => {
  it("returns timeline, diagnosis, patches, replays, audit summary, and fingerprint", async () => {
    const { app, repository, headersA } = makeHarness();
    repository.add(
      failureRecord({
        diagnosis: {
          id: DIAGNOSIS_ID,
          tenantId: TENANT_A,
          failureId: FAILURE_NEW,
          failureClass: "TimeoutError",
          summary: "upstream timed out",
          confidence: 0.88,
          createdAt: "2026-01-02T04:00:00.000Z",
        },
        patches: [
          {
            id: PATCH_ID,
            tenantId: TENANT_A,
            failureId: FAILURE_NEW,
            diagnosisId: DIAGNOSIS_ID,
            status: "proposed",
            patch: { changes: [] },
            createdAt: "2026-01-02T05:00:00.000Z",
            updatedAt: "2026-01-02T05:00:00.000Z",
          },
        ],
        replays: [
          {
            id: REPLAY_ID,
            tenantId: TENANT_A,
            failureId: FAILURE_NEW,
            patchId: PATCH_ID,
            status: "passed",
            result: { ok: true },
            createdAt: "2026-01-02T06:00:00.000Z",
          },
        ],
        auditEvents: [
          {
            id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
            tenantId: TENANT_A,
            actor: "api",
            action: "status_transition",
            payload: { failure_id: FAILURE_NEW, from: "new", to: "diagnosing" },
            createdAt: "2026-01-02T07:00:00.000Z",
          },
          {
            id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            tenantId: TENANT_A,
            actor: "api",
            action: "status_transition",
            payload: { failure_id: FAILURE_NEW, from: "received", to: "new" },
            createdAt: "2026-01-02T03:05:00.000Z",
          },
        ],
      }),
    );

    const unauthorized = await app.request(`/api/failures/${FAILURE_NEW}`);
    expect(unauthorized.status).toBe(401);

    const response = await app.request(`/api/failures/${FAILURE_NEW}`, {
      headers: headersA,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      id: FAILURE_NEW,
      tenant_id: TENANT_A,
      instance_id: INSTANCE_ID,
      instance_label: "Walk n8n Cloud",
      status: "new",
      workflow_id: "wf-1",
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(body.timeline).toEqual(timeline);
    expect(body.diagnosis).toMatchObject({
      id: DIAGNOSIS_ID,
      failure_class: "TimeoutError",
    });
    expect(body.patches).toHaveLength(1);
    expect(body.replays).toHaveLength(1);
    expect(body.audit_summary).toMatchObject({
      total: 2,
      latest_at: "2026-01-02T07:00:00.000Z",
    });
    expect(
      (body.audit_summary as { events: Array<Record<string, unknown>> }).events[0],
    ).toMatchObject({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" });
  });

  it("returns JSON 404 for malformed, unknown, and cross-tenant ids", async () => {
    const { app, repository, headersA, headersB } = makeHarness();
    repository.add(failureRecord());
    for (const path of [
      "/api/failures/not-a-uuid",
      `/api/failures/${FAILURE_VERIFIED}`,
      `/api/failures/${FAILURE_NEW}`,
    ]) {
      const response = await app.request(path, {
        headers: path.endsWith(FAILURE_NEW) ? headersB : headersA,
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
    }
  });
});

describe("failure dismiss and transition routes", () => {
  it("dismisses a failure once, is idempotent, and records an audit event", async () => {
    const { app, repository, headersA, headersB } = makeHarness();
    repository.add(failureRecord());

    const unauthorized = await app.request(`/api/failures/${FAILURE_NEW}/dismiss`, {
      method: "POST",
    });
    expect(unauthorized.status).toBe(401);

    const crossTenant = await app.request(`/api/failures/${FAILURE_NEW}/dismiss`, {
      method: "POST",
      headers: headersB,
    });
    expect(crossTenant.status).toBe(404);

    const response = await app.request(`/api/failures/${FAILURE_NEW}/dismiss`, {
      method: "POST",
      headers: headersA,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, id: FAILURE_NEW, status: "dismissed" });
    expect(repository.transitions).toHaveLength(1);

    const readBack = await app.request(`/api/failures/${FAILURE_NEW}`, {
      headers: headersA,
    });
    const detail = (await readBack.json()) as Record<string, unknown>;
    expect(detail.status).toBe("dismissed");
    expect(detail.audit_summary).toMatchObject({
      total: 1,
      events: [
        expect.objectContaining({
          action: "status_transition",
          payload: expect.objectContaining({
            failure_id: FAILURE_NEW,
            from: "new",
            to: "dismissed",
            stage: "api",
          }),
        }),
      ],
    });

    const idempotent = await app.request(`/api/failures/${FAILURE_NEW}/dismiss`, {
      method: "POST",
      headers: headersA,
    });
    expect(idempotent.status).toBe(200);
    expect(repository.transitions).toHaveLength(1);
    const malformedDismiss = await app.request("/api/failures/not-a-uuid/dismiss", {
      method: "POST",
      headers: headersA,
    });
    expect(malformedDismiss.status).toBe(404);
  });

  it("dismisses a persisted replay_failed failure through the api stage", async () => {
    const { app, repository, headersA } = makeHarness();
    repository.add(
      failureRecord({ id: FAILURE_REPLAY_FAILED, status: "replay_failed" }),
    );

    const response = await app.request(
      `/api/failures/${FAILURE_REPLAY_FAILED}/dismiss`,
      { method: "POST", headers: headersA },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      id: FAILURE_REPLAY_FAILED,
      status: "dismissed",
    });
    expect(repository.transitions).toEqual([
      {
        tenantId: TENANT_A,
        failureId: FAILURE_REPLAY_FAILED,
        expectedStatus: "replay_failed",
        nextStatus: "dismissed",
        stage: "api",
      },
    ]);
  });

  it("rejects illegal transitions with 409 across transition aliases", async () => {
    const { app, repository, headersA } = makeHarness();
    repository.add(failureRecord({ id: FAILURE_VERIFIED, status: "verified" }));

    const attempts = [
      app.request(`/api/failures/${FAILURE_VERIFIED}/transition`, {
        method: "POST",
        headers: { ...headersA, "content-type": "application/json" },
        body: JSON.stringify({ status: "diagnosing" }),
      }),
      app.request(`/api/failures/${FAILURE_VERIFIED}`, {
        method: "PATCH",
        headers: { ...headersA, "content-type": "application/json" },
        body: JSON.stringify({ to: "diagnosing" }),
      }),
      app.request(`/api/failures/${FAILURE_VERIFIED}/status`, {
        method: "POST",
        headers: { ...headersA, "content-type": "application/json" },
        body: JSON.stringify({ target: "diagnosing" }),
      }),
    ];
    for (const responsePromise of attempts) {
      const response = await responsePromise;
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: "invalid_transition",
        from: "verified",
        to: "diagnosing",
      });
    }
    expect(repository.transitions).toHaveLength(0);
    expect(repository.records.get(FAILURE_VERIFIED)?.status).toBe("verified");
  });

  it("allows owned transitions, propagates stage conflicts, and rejects malformed input", async () => {
    const { app, repository, headersA } = makeHarness();
    repository.add(failureRecord({ status: "new" }));

    const invalidBodies = [
      "",
      "{",
      "[]",
      JSON.stringify({}),
      JSON.stringify({ status: 42 }),
    ];
    for (const raw of invalidBodies) {
      const response = await app.request(`/api/failures/${FAILURE_NEW}/transition`, {
        method: "POST",
        headers: { ...headersA, "content-type": "application/json" },
        body: raw,
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_request" });
    }

    const wrongStage = await app.request(`/api/failures/${FAILURE_NEW}/status`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ status: "diagnosing", stage: "diagnosis" }),
    });
    expect(wrongStage.status).toBe(409);
    expect(await wrongStage.json()).toEqual({
      error: "stage_not_owner",
      from: "new",
      to: "diagnosing",
    });

    const allowed = await app.request(`/api/failures/${FAILURE_NEW}/transition`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ nextStatus: "diagnosing", stage: "capture" }),
    });
    expect(allowed.status).toBe(200);
    const allowedBody = (await allowed.json()) as Record<string, unknown>;
    expect(allowedBody).toMatchObject({
      ok: true,
      id: FAILURE_NEW,
      status: "diagnosing",
    });
    expect(repository.transitions).toHaveLength(1);

    const unknownFailure = await app.request(
      "/api/failures/00000000-0000-4000-8000-000000000000/transition",
      {
        method: "POST",
        headers: { ...headersA, "content-type": "application/json" },
        body: JSON.stringify({ status: "diagnosing" }),
      },
    );
    expect(unknownFailure.status).toBe(404);
    expect(await unknownFailure.json()).toEqual({ error: "not_found" });

    const malformedId = await app.request("/api/failures/not-a-uuid/transition", {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ status: "diagnosing" }),
    });
    expect(malformedId.status).toBe(404);
  });
});
