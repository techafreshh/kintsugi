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
import { serializeFailureDetail } from "../apps/server/src/api/failures.js";
import { serializeReplay } from "../apps/server/src/api/replay-view.js";
import type { FailureDetailEntry } from "../apps/server/src/failures/index.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";
import {
  createReplayService,
  REPLAY_ASSERTION_TYPES,
  type ReplayArtifactWriter,
  type ReplayEnqueuer,
  type ReplayJob,
  type ReplayPatchContext,
  type ReplayRecord,
  type ReplayRepository,
} from "../apps/server/src/replay/index.js";
import { REPLAY_QUEUE } from "../apps/server/src/queue/contracts.js";
import type { MetadataJob } from "../apps/server/src/worker/handlers/types.js";
import { createReplayJobHandler } from "../apps/server/src/worker/handlers/replay.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const PATCH_ID = "99999999-9999-4999-8999-999999999999";
const PATCH_READY_2 = "99999999-9999-4999-8999-999999999998";
const PATCH_NOT_READY = "99999999-9999-4999-8999-999999999997";
const TOKEN_A = "replay-session-a";
const TOKEN_B = "replay-session-b";
const NOW = "2026-03-02T12:00:00.000Z";

function nextUuid(counter: { value: number }): string {
  const id = counter.value;
  counter.value += 1;
  return `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`;
}

class MemoryReplayRepository implements ReplayRepository {
  readonly contexts = new Map<string, ReplayPatchContext>();
  readonly records = new Map<string, ReplayRecord>();
  readonly deleted: string[] = [];
  private readonly counter = { value: 1 };

  addContext(context: Partial<ReplayPatchContext> & { id: string }): void {
    this.contexts.set(context.id, {
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      status: "patch_ready",
      approved: false,
      failureStatus: "patched",
      patch: { ops: [] },
      ...context,
    });
  }

  async findPatchContext(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayPatchContext | null> {
    const context = this.contexts.get(patchId);
    if (context === undefined || context.tenantId !== tenantId) return null;
    return { ...context };
  }

  async insertQueuedReplay(
    input: Parameters<ReplayRepository["insertQueuedReplay"]>[0],
  ): Promise<ReplayRecord> {
    const id = nextUuid(this.counter);
    const record: ReplayRecord = {
      id,
      tenantId: input.tenantId,
      failureId: input.failureId,
      patchId: input.patchId,
      status: "queued",
      runnerType: input.runnerType,
      assertions: input.assertions,
      outcome: null,
      mockedCalls: 0,
      violations: 0,
      logsObjectKey: null,
      durationMs: 0,
      startedAt: input.startedAt,
      completedAt: null,
      result: input.result ?? {},
      createdAt: input.startedAt,
    };
    this.records.set(id, record);
    return { ...record };
  }

  async recordResult(
    input: Parameters<ReplayRepository["recordResult"]>[0],
  ): Promise<ReplayRecord | null> {
    const record = this.records.get(input.replayId);
    if (record === undefined || record.tenantId !== input.tenantId) return null;
    if (record.outcome !== null) return null;
    const updated: ReplayRecord = {
      ...record,
      status: input.outcome,
      outcome: input.outcome,
      assertions: input.assertions,
      mockedCalls: input.mockedCalls,
      violations: input.violations,
      logsObjectKey: input.logsObjectKey,
      durationMs: input.durationMs,
      startedAt: input.startedAt,
      completedAt: input.completedAt,
      result: input.result,
    };
    this.records.set(record.id, updated);
    return { ...updated };
  }

  async findReplay(
    tenantId: string,
    replayId: string,
  ): Promise<ReplayRecord | null> {
    const record = this.records.get(replayId);
    if (record === undefined || record.tenantId !== tenantId) return null;
    return { ...record };
  }

  async findLatestReplayForPatch(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayRecord | null> {
    const records = await this.listReplaysForPatch(tenantId, patchId);
    return records.length === 0 ? null : records[records.length - 1]!;
  }

  async listReplaysForPatch(
    tenantId: string,
    patchId: string,
  ): Promise<ReplayRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.tenantId === tenantId && record.patchId === patchId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async deleteReplay(tenantId: string, replayId: string): Promise<void> {
    const record = this.records.get(replayId);
    if (record === undefined || record.tenantId !== tenantId) return;
    this.records.delete(replayId);
    this.deleted.push(replayId);
  }
}

class MemoryArtifacts implements ReplayArtifactWriter {
  readonly files = new Map<string, { tenantId: string; id: string; data: string; contentType: string }>();

  store(input: { tenantId: string; id: string; data: string; contentType: string }): unknown {
    const key = `tenant/${input.tenantId}/${input.id}`;
    this.files.set(key, { ...input });
    return { key };
  }
}

class FakeEnqueuer implements ReplayEnqueuer {
  readonly jobs: ReplayJob[] = [];
  fail = false;

  async enqueue(job: ReplayJob): Promise<unknown> {
    if (this.fail) throw new Error("queue unavailable");
    this.jobs.push(job);
    return job.replayId;
  }
}

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-replay-http-"));
afterAll(() => {
  rmSync(artifactsRoot, { recursive: true, force: true });
});

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_A) return { tenantId: TENANT_A, userId: USER_A, role: "owner" };
    if (token === TOKEN_B) return { tenantId: TENANT_B, userId: USER_A, role: "member" };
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

function jobFrom(replayId: string): Record<string, unknown> {
  return {
    tenantId: TENANT_A,
    replayId,
    patchId: PATCH_ID,
    failureId: FAILURE_ID,
    runnerType: "runner",
  };
}

describe("replay HTTP routes and serialization", () => {
  function routeHarness() {
    const repository = new MemoryReplayRepository();
    repository.addContext({ id: PATCH_ID });
    repository.addContext({ id: PATCH_READY_2, approved: true });
    repository.addContext({
      id: PATCH_NOT_READY,
      status: "proposed",
      failureStatus: "diagnosed",
    });
    const enqueuer = new FakeEnqueuer();
    const artifacts = new MemoryArtifacts();
    const service = createReplayService({
      repository,
      artifacts,
      enqueue: enqueuer,
      now: () => NOW,
    });
    const app = createApp({
      auth: new FakeAuthService(),
      artifacts: new ArtifactStore({ root: artifactsRoot }),
      instances: instancesStub,
      capture: {
        maxPayloadBytes: 1024,
        async capture() {
          return { status: "not_found" as const };
        },
      },
      replay: service,
    });
    return {
      app,
      repository,
      service,
      enqueuer,
      headersA: { cookie: `kintsugi_session=${TOKEN_A}` },
      headersB: { cookie: `kintsugi_session=${TOKEN_B}` },
    };
  }

  it("requires auth and queues replays with 202 and queued report fields", async () => {
    const { app, headersA, enqueuer } = routeHarness();
    const unauthorized = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
    });
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toEqual({ error: "unauthorized" });

    const response = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: headersA,
    });
    expect(response.status).toBe(202);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      status: "queued",
      runner_type: "runner",
      outcome: null,
      mocked_calls: 0,
      violations: 0,
      logs_object_key: null,
      duration_ms: 0,
      started_at: NOW,
      replay_id: expect.any(String),
    });
    expect(Array.isArray(body.assertions)).toBe(true);
    expect((body.assertions as Array<Record<string, unknown>>).map((a) => a.name)).toEqual([
      ...REPLAY_ASSERTION_TYPES,
    ]);
    expect(body.failed_assertions).toEqual([]);
    expect(body.replay).toMatchObject({
      id: body.id,
      status: "queued",
      failed_assertions: [],
    });
    expect(enqueuer.jobs).toHaveLength(1);
  });

  it("validates ids, bodies, strategies, statuses, and approval with JSON errors", async () => {
    const { app, headersA, headersB, enqueuer } = routeHarness();
    expect(
      (
        await app.request("/api/patches/not-a-uuid/replay", {
          method: "POST",
          headers: headersA,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/patches/${PATCH_ID}/replay`, {
          method: "POST",
          headers: headersB,
        })
      ).status,
    ).toBe(404);
    const malformed = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: "{broken",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "invalid_request" });

    const badStrategy = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ strategy: "bogus" }),
    });
    expect(badStrategy.status).toBe(400);
    expect(await badStrategy.json()).toEqual({ error: "invalid_request" });

    const badAssertions = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ assertions: { name: "timeout", passed: true } }),
    });
    expect(badAssertions.status).toBe(400);

    const notReady = await app.request(`/api/patches/${PATCH_NOT_READY}/replay`, {
      method: "POST",
      headers: headersA,
    });
    expect(notReady.status).toBe(409);
    expect(await notReady.json()).toMatchObject({
      error: "invalid_status",
      status: "proposed",
    });

    const unapprovedRetry = await app.request(
      `/api/patches/${PATCH_ID}/replay`,
      {
        method: "POST",
        headers: { ...headersA, "content-type": "application/json" },
        body: JSON.stringify({ strategy: "retry" }),
      },
    );
    expect(unapprovedRetry.status).toBe(409);
    expect(await unapprovedRetry.json()).toEqual({ error: "approval_required" });
    expect(enqueuer.jobs).toHaveLength(0);

    const approvedRetry = await app.request(
      `/api/patches/${PATCH_READY_2}/replay`,
      {
        method: "POST",
        headers: { ...headersA, "content-type": "application/json" },
        body: JSON.stringify({ strategy: "retry" }),
      },
    );
    expect(approvedRetry.status).toBe(202);
    const approvedBody = (await approvedRetry.json()) as Record<string, unknown>;
    expect(approvedBody.runner_type).toBe("retry");
  });

  it("returns queued and persisted reports with metrics and timestamps on reads", async () => {
    const { app, service, headersA, headersB } = routeHarness();
    const created = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ assertions: [{ name: "timeout", passed: true }] }),
    });
    expect(created.status).toBe(202);
    const createdBody = (await created.json()) as Record<string, unknown>;
    const replayId = String(createdBody.replay_id);

    const persisted = await service.persistResult({
      tenantId: TENANT_A,
      replayId,
      assertions: [
        { name: "failing_node_succeeds", passed: true },
        { name: "timeout", passed: true },
      ],
      mocked_calls: 5,
      violations: 0,
      duration_ms: 230,
      started_at: "2026-03-02T11:59:00.000Z",
      completed_at: NOW,
      logs: { output: "ok" },
    });
    expect(persisted.status).toBe("persisted");

    const latest = await app.request(`/api/patches/${PATCH_ID}/replay`, {
      headers: headersA,
    });
    expect(latest.status).toBe(200);
    const latestBody = (await latest.json()) as Record<string, unknown>;
    expect(latestBody).toMatchObject({
      id: replayId,
      outcome: "passed",
      mocked_calls: 5,
      violations: 0,
      duration_ms: 230,
      started_at: "2026-03-02T11:59:00.000Z",
      completed_at: NOW,
      runner_type: "runner",
      logs_object_key: `tenant/${TENANT_A}/replay-${replayId}`,
    });
    expect(latestBody.report).toMatchObject({
      outcome: "passed",
      mocked_calls: 5,
      duration_ms: 230,
      started_at: "2026-03-02T11:59:00.000Z",
    });
    expect(latestBody.assertions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "failing_node_succeeds", passed: true }),
      ]),
    );

    const list = await app.request(`/api/patches/${PATCH_ID}/replays`, {
      headers: headersA,
    });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { replays: Array<Record<string, unknown>> };
    expect(listBody.replays).toHaveLength(1);
    expect(listBody.replays[0]).toMatchObject({ id: replayId, outcome: "passed" });

    const byId = await app.request(`/api/replays/${replayId}`, {
      headers: headersA,
    });
    expect(byId.status).toBe(200);
    expect(await byId.json()).toMatchObject({
      id: replayId,
      outcome: "passed",
      mocked_calls: 5,
      duration_ms: 230,
      started_at: "2026-03-02T11:59:00.000Z",
    });

    const crossTenant = await app.request(`/api/replays/${replayId}`, {
      headers: headersB,
    });
    expect(crossTenant.status).toBe(404);
  });

  it("redacts queued and persisted assertion and error payloads on replay reads", async () => {
    const { app, service, repository, headersA } = routeHarness();
    const created = await app.request(`/api/patches/${PATCH_READY_2}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({
        assertions: [
          {
            name: "timeout",
            passed: true,
            expected: "token=queued-expected-secret",
            message: "token=queued-message-secret",
            extra: { note: "password=queued-extra-secret" },
          },
        ],
      }),
    });
    expect(created.status).toBe(202);
    const createdBody = (await created.json()) as Record<string, unknown>;
    const replayId = String(createdBody.replay_id);
    const secrets = [
      "queued-expected-secret",
      "queued-message-secret",
      "queued-extra-secret",
      "persisted-error-secret",
      "persisted-expected-secret",
      "persisted-actual-secret",
      "persisted-message-secret",
      "persisted-extra-secret",
    ];
    const createdText = JSON.stringify(createdBody);
    for (const secret of secrets) expect(createdText).not.toContain(secret);
    expect(createdText).toContain("[REDACTED]");

    const rawQueued = repository.records.get(replayId);
    expect(rawQueued).toBeDefined();
    const rawQueuedText = JSON.stringify(rawQueued);
    for (const secret of secrets) expect(rawQueuedText).not.toContain(secret);
    expect(rawQueuedText).toContain("[REDACTED]");

    const persisted = await service.persistResult({
      tenantId: TENANT_A,
      replayId,
      error: "runner failed with token=persisted-error-secret",
      assertions: [
        {
          name: "output_shape",
          passed: false,
          expected: "token=persisted-expected-secret",
          actual: "token=persisted-actual-secret",
          message: "token=persisted-message-secret",
          extra: { note: "password=persisted-extra-secret" },
        },
      ],
    });
    expect(persisted.status).toBe("persisted");

    const byId = await app.request(`/api/replays/${replayId}`, {
      headers: headersA,
    });
    expect(byId.status).toBe(200);
    const byIdText = await byId.text();
    for (const secret of secrets) expect(byIdText).not.toContain(secret);
    const byIdBody = JSON.parse(byIdText) as Record<string, unknown>;
    expect(byIdBody.outcome).toBe("error");
    expect(
      ((byIdBody.result as Record<string, unknown>).error as string),
    ).toContain("[REDACTED]");
    expect(
      (byIdBody.assertions as Array<Record<string, unknown>>).map(
        (assertion) => assertion.name,
      ),
    ).toEqual(["output_shape"]);
    expect(
      (((byIdBody.report as Record<string, unknown>).result as Record<
        string,
        unknown
      >).error as string),
    ).toContain("[REDACTED]");

    const latest = await app.request(`/api/patches/${PATCH_READY_2}/replay`, {
      headers: headersA,
    });
    expect(latest.status).toBe(200);
    expect(byIdText).toContain("[REDACTED]");

    const latestText = await latest.text();
    for (const secret of secrets) expect(latestText).not.toContain(secret);
    expect(latestText).toContain("[REDACTED]");
    expect((JSON.parse(latestText) as Record<string, unknown>).outcome).toBe(
      "error",
    );
  });

  it("serializes legacy replay rows and failure-detail replays with report fields", () => {
    const legacy = serializeReplay({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      patchId: PATCH_ID,
      status: "passed",
      result: {
        outcome: "passed",
        mocked_calls: 2,
        duration_ms: 55,
        started_at: "2026-03-02T10:00:00.000Z",
        logs_object_key: `tenant/${TENANT_A}/replay-legacy`,
        assertions: [{ name: "timeout", passed: true }],
      },
      createdAt: NOW,
    });
    expect(legacy).toMatchObject({
      outcome: "passed",
      mocked_calls: 2,
      duration_ms: 55,
      started_at: "2026-03-02T10:00:00.000Z",
      logs_object_key: `tenant/${TENANT_A}/replay-legacy`,
    });

    const legacyViolating = serializeReplay({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      patchId: PATCH_ID,
      status: "passed",
      outcome: "passed",
      violations: 1,
      result: {
        outcome: "passed",
        violations: 1,
        assertions: [{ name: "timeout", passed: true }],
      },
      createdAt: NOW,
    });
    expect(legacyViolating.outcome).toBe("failed");

    const errored = serializeReplay({
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      patchId: PATCH_ID,
      status: "error",
      runnerType: "runner",
      outcome: "error",
      assertions: [
        { name: "timeout", type: "timeout", passed: false },
        { name: "output_shape", type: "output_shape", passed: false },
      ],
      result: {},
      createdAt: NOW,
    });
    expect(errored.failed_assertions).toEqual([]);
    expect(errored.outcome).toBe("error");

    const secretLegacy = serializeReplay({
      id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      patchId: PATCH_ID,
      status: "failed",
      runnerType: "token=legacy-runner-secret",
      outcome: "failed",
      logsObjectKey: "tenant/token=legacy-logs-key-secret",
      startedAt: "token=legacy-started-secret",
      completedAt: "password=legacy-completed-secret",
      assertions: [
        {
          name: "output_shape",
          type: "output_shape",
          passed: false,
          expected: "token=legacy-expected-secret",
          actual: "token=legacy-actual-secret",
          message: "token=legacy-message-secret",
          extra: {
            note: "password=legacy-extra-secret",
            token: "legacy-nested-assertion-secret",
          },
        },
      ],
      result: {
        outcome: "failed",
        error: "runner failed with token=legacy-result-error-secret",
        backend: "token=legacy-backend-secret",
        nested: { authorization: "Bearer legacy-result-auth-secret" },
      },
      createdAt: NOW,
    });
    const secretSerialized = JSON.stringify(secretLegacy);
    for (const secret of [
      "legacy-runner-secret",
      "legacy-logs-key-secret",
      "legacy-started-secret",
      "legacy-completed-secret",
      "legacy-expected-secret",
      "legacy-actual-secret",
      "legacy-message-secret",
      "legacy-extra-secret",
      "legacy-nested-assertion-secret",
      "legacy-result-error-secret",
      "legacy-backend-secret",
      "legacy-result-auth-secret",
    ]) {
      expect(secretSerialized).not.toContain(secret);
    }
    expect(secretSerialized).toContain("[REDACTED]");
    expect(secretLegacy.outcome).toBe("failed");
    expect(secretLegacy.failed_assertions).toEqual(["output_shape"]);
    expect(String(secretLegacy.runner_type)).toContain("[REDACTED]");
    expect(String(secretLegacy.logs_object_key)).toContain("[REDACTED]");
    expect(String(secretLegacy.started_at)).toContain("[REDACTED]");
    expect(String(secretLegacy.completed_at)).toContain("[REDACTED]");
    expect(
      (secretLegacy.assertions as Array<Record<string, unknown>>).map(
        (assertion) => assertion.name,
      ),
    ).toEqual(["output_shape"]);

    const detail: FailureDetailEntry = {
      failure: {
        id: FAILURE_ID,
        tenantId: TENANT_A,
        instanceId: null,
        workflowId: "wf-1",
        executionId: "exec-1",
        status: "patched",
        artifactKey: null,
        payloadObjectKey: null,
        timeline: null,
        timelineObjectKey: null,
        executionObjectKey: null,
        workflowObjectKey: null,
        errorMessage: "failed",
        payload: {},
        captureCompletedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      fingerprint: "f".repeat(64),
      diagnosis: null,
      patches: [],
      replays: [
        {
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          tenantId: TENANT_A,
          failureId: FAILURE_ID,
          patchId: PATCH_ID,
          status: "failed",
          outcome: "failed",
          runnerType: "test-run",
          assertions: [{ name: "output_shape", type: "output_shape", passed: false }],
          mockedCalls: 1,
          violations: 1,
          logsObjectKey: `tenant/${TENANT_A}/replay-x`,
          durationMs: 90,
          startedAt: NOW,
          completedAt: NOW,
          result: {},
          createdAt: NOW,
        },
        {
          id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          tenantId: TENANT_A,
          failureId: FAILURE_ID,
          patchId: PATCH_ID,
          status: "failed",
          outcome: "failed",
          runnerType: "token=detail-runner-secret",
          assertions: [
            {
              name: "output_shape",
              type: "output_shape",
              passed: false,
              expected: "token=detail-expected-secret",
              extra: { note: "password=detail-extra-secret" },
            },
          ],
          mockedCalls: 0,
          violations: 0,
          logsObjectKey: "tenant/token=detail-logs-key-secret",
          durationMs: 12,
          startedAt: "token=detail-started-secret",
          completedAt: "password=detail-completed-secret",
          result: {
            backend: "token=detail-backend-secret",
            error: "runner failed with token=detail-result-error-secret",
          },
          createdAt: NOW,
        },
      ],
      auditEvents: [],
      traces: [],
    };
    const serialized = serializeFailureDetail(detail);
    const replays = serialized.replays as Array<Record<string, unknown>>;
    expect(replays[0]).toMatchObject({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      outcome: "failed",
      runner_type: "test-run",
      mocked_calls: 1,
      duration_ms: 90,
      started_at: NOW,
      logs_object_key: `tenant/${TENANT_A}/replay-x`,
      failed_assertions: ["output_shape"],
    });
    const detailText = JSON.stringify(serialized);
    for (const secret of [
      "detail-runner-secret",
      "detail-expected-secret",
      "detail-extra-secret",
      "detail-logs-key-secret",
      "detail-started-secret",
      "detail-completed-secret",
      "detail-backend-secret",
      "detail-result-error-secret",
    ]) {
      expect(detailText).not.toContain(secret);
    }
    expect(detailText).toContain("[REDACTED]");
    expect(replays[1]).toMatchObject({
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      outcome: "failed",
      failed_assertions: ["output_shape"],
    });
    expect(String(replays[1]?.runner_type)).toContain("[REDACTED]");
  });

  it("redacts legacy replay report fields on GET /api/replays/:id", async () => {
    const { app, repository, headersA } = routeHarness();
    const replayId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    repository.records.set(replayId, {
      id: replayId,
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      patchId: PATCH_ID,
      status: "failed",
      runnerType: "token=route-runner-secret",
      assertions: [
        {
          name: "output_shape",
          type: "output_shape",
          passed: false,
          expected: "token=route-expected-secret",
          actual: "token=route-actual-secret",
          message: "token=route-message-secret",
          extra: { note: "password=route-extra-secret" },
        },
      ],
      outcome: "failed",
      mockedCalls: 1,
      violations: 0,
      logsObjectKey: "tenant/token=route-logs-key-secret",
      durationMs: 10,
      startedAt: "token=route-started-secret",
      completedAt: "password=route-completed-secret",
      result: {
        outcome: "failed",
        error: "runner failed with token=route-result-error-secret",
        backend: "token=route-backend-secret",
      },
      createdAt: NOW,
    });
    const response = await app.request(`/api/replays/${replayId}`, {
      headers: headersA,
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    for (const secret of [
      "route-runner-secret",
      "route-expected-secret",
      "route-actual-secret",
      "route-message-secret",
      "route-extra-secret",
      "route-logs-key-secret",
      "route-started-secret",
      "route-completed-secret",
      "route-result-error-secret",
      "route-backend-secret",
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain("[REDACTED]");
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(body.outcome).toBe("failed");
    expect(body.failed_assertions).toEqual(["output_shape"]);
    expect((body.assertions as Array<Record<string, unknown>>)[0]).toMatchObject({
      name: "output_shape",
      passed: false,
    });
    expect(String(body.runner_type)).toContain("[REDACTED]");
    expect(String(body.logs_object_key)).toContain("[REDACTED]");
    expect(String(body.started_at)).toContain("[REDACTED]");
    expect(String(body.completed_at)).toContain("[REDACTED]");
  });

  it("mounts the replay worker handler to persist unavailable-strategy errors", async () => {
    const repository = new MemoryReplayRepository();
    repository.addContext({ id: PATCH_ID });
    const service = createReplayService({ repository, now: () => NOW });
    const queued = await service.enqueue({ tenantId: TENANT_A, patchId: PATCH_ID });
    if (queued.status !== "queued") throw new Error("expected queued");
    const handler = createReplayJobHandler(service);
    await handler([
      {
        id: "job-1",
        name: REPLAY_QUEUE,
        data: jobFrom(queued.replayId),
        retryCount: 1,
      } as unknown as MetadataJob,
    ]);
    const record = await repository.findReplay(TENANT_A, queued.replayId);
    expect(record?.outcome).toBe("error");
    expect(record?.logsObjectKey).toBe(`tenant/${TENANT_A}/replay-${queued.replayId}`);
    await expect(
      handler([{ id: "job-2", name: REPLAY_QUEUE, data: {}, retryCount: 0 } as unknown as MetadataJob]),
    ).rejects.toThrow(/missing/);
  });

  it("preflights test-run enqueue: triggerless returns 409 with no job, trigger queues 202 test-run", async () => {
    const TRIGGERLESS_PATCH = "99999999-9999-4999-8999-999999999990";
    const TRIGGER_PATCH = "99999999-9999-4999-8999-999999999991";
    const { app, repository, enqueuer, headersA } = routeHarness();
    repository.addContext({
      id: TRIGGERLESS_PATCH,
      workflowId: "wf-1",
      instanceId: "instance-1",
      patch: {
        patched_workflow: {
          nodes: [{ name: "Set", type: "n8n-nodes-base.set" }],
          connections: {},
        },
      },
    });
    repository.addContext({
      id: TRIGGER_PATCH,
      workflowId: "wf-1",
      instanceId: "instance-1",
      patch: {
        patched_workflow: {
          nodes: [{ name: "Evaluation", type: "n8n-nodes-base.evaluationTrigger" }],
          connections: {},
        },
      },
    });

    const blocked = await app.request(
      `/api/patches/${TRIGGERLESS_PATCH}/replay`,
      {
        method: "POST",
        headers: { ...headersA, "content-type": "application/json" },
        body: JSON.stringify({ strategy: "test-run" }),
      },
    );
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({
      error: "evaluation_trigger_missing",
      detail: "workflow has no configured evaluation trigger",
    });
    expect(enqueuer.jobs).toHaveLength(0);
    expect(await repository.findLatestReplayForPatch(TENANT_A, TRIGGERLESS_PATCH)).toBeNull();

    const queued = await app.request(`/api/patches/${TRIGGER_PATCH}/replay`, {
      method: "POST",
      headers: { ...headersA, "content-type": "application/json" },
      body: JSON.stringify({ strategy: "test-run" }),
    });
    expect(queued.status).toBe(202);
    const queuedBody = (await queued.json()) as Record<string, unknown>;
    expect(queuedBody).toMatchObject({
      ok: true,
      status: "queued",
      runner_type: "test-run",
      outcome: null,
    });
    expect(
      (queuedBody.assertions as Array<Record<string, unknown>>).map(
        (assertion) => assertion.name,
      ),
    ).toEqual([...REPLAY_ASSERTION_TYPES]);
    expect(enqueuer.jobs).toHaveLength(1);
    expect(enqueuer.jobs[0]?.runnerType).toBe("test-run");
  });
});
