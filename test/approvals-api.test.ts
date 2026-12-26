import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import type {
  ApprovalApproveOutcome,
  ApprovalMutationOutcome,
  ApprovalPatchContext,
  ApprovalRollbackOutcome,
  ApprovalService,
  ApprovalServiceInput,
} from "../apps/server/src/approvals/index.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";
import type {
  VerifyProdContext,
  VerifyProdOutcome,
  VerifyProdService,
} from "../apps/server/src/verify-prod/index.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FAILURE_ID = "44444444-4444-4444-8444-444444444444";
const PATCH_ID = "99999999-9999-4999-8999-999999999999";
const APPROVAL_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const TOKEN_OWNER = "approval-owner";
const TOKEN_MEMBER = "approval-member";
const TOKEN_B = "approval-tenant-b";
const NOW = "2026-03-05T10:00:00.000Z";

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-approvals-api-"));
afterAll(() => {
  rmSync(artifactsRoot, { recursive: true, force: true });
});

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === TOKEN_OWNER) {
      return { tenantId: TENANT_A, userId: USER_A, role: "owner" };
    }
    if (token === TOKEN_MEMBER) {
      return { tenantId: TENANT_A, userId: USER_A, role: "member" };
    }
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

function makeContext(
  overrides: Partial<ApprovalPatchContext> = {},
): ApprovalPatchContext {
  return {
    id: PATCH_ID,
    tenantId: TENANT_A,
    failureId: FAILURE_ID,
    instanceId: INSTANCE_ID,
    workflowId: "wf-42",
    status: "published",
    failureStatus: "published",
    patch: { patched_workflow: { nodes: [] } },
    riskLevel: "low",
    failurePayload: {},
    payloadObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    approvalId: APPROVAL_ID,
    approvalStatus: "published",
    decidedBy: USER_A,
    decidedAt: NOW,
    diagnosis: null,
    latestReplay: {
      id: "replay-1",
      tenantId: TENANT_A,
      failureId: FAILURE_ID,
      patchId: PATCH_ID,
      status: "passed",
      runnerType: "runner",
      assertions: [],
      outcome: "passed",
      mockedCalls: 0,
      violations: 0,
      logsObjectKey: null,
      durationMs: 0,
      startedAt: NOW,
      completedAt: NOW,
      result: {},
      createdAt: NOW,
    },
    snapshotArtifactKey: `tenant/${TENANT_A}/snapshot-${PATCH_ID}`,
    snapshotVersionId: "v1",
    publishedVersionId: "v2",
    publishedAt: NOW,
    rolledBackAt: null,
    restoredVersionId: null,
    verifiedAt: null,
    verifiedExecutionId: null,
    mttrMs: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

class FakeApprovalService implements ApprovalService {
  readonly calls: Array<{ method: string; input: unknown }> = [];
  readonly contexts = new Map<string, ApprovalPatchContext>();
  approveOutcome: ApprovalApproveOutcome = { status: "not_found" };
  rollbackOutcome: ApprovalRollbackOutcome = { status: "not_found" };
  sendBackOutcome: ApprovalMutationOutcome = { status: "not_found" };
  dismissOutcome: ApprovalMutationOutcome = { status: "not_found" };
  rejectOutcome: ApprovalMutationOutcome = { status: "not_found" };

  async approve(input: ApprovalServiceInput): Promise<ApprovalApproveOutcome> {
    this.calls.push({ method: "approve", input });
    return this.approveOutcome;
  }

  async rollback(input: ApprovalServiceInput): Promise<ApprovalRollbackOutcome> {
    this.calls.push({ method: "rollback", input });
    return this.rollbackOutcome;
  }

  async sendBack(
    input: ApprovalServiceInput & { message?: string | null; reason?: string | null },
  ): Promise<ApprovalMutationOutcome> {
    this.calls.push({ method: "sendBack", input });
    return this.sendBackOutcome;
  }

  async dismiss(
    input: ApprovalServiceInput & { reason?: string | null },
  ): Promise<ApprovalMutationOutcome> {
    this.calls.push({ method: "dismiss", input });
    return this.dismissOutcome;
  }

  async reject(
    input: ApprovalServiceInput & {
      reason?: string | null;
      message?: string | null;
    },
  ): Promise<ApprovalMutationOutcome> {
    this.calls.push({ method: "reject", input });
    return this.rejectOutcome;
  }

  async list(tenantId: string): Promise<ApprovalPatchContext[]> {
    return [...this.contexts.values()].filter((entry) => entry.tenantId === tenantId);
  }

  async get(
    tenantId: string,
    id: string,
  ): Promise<ApprovalPatchContext | null> {
    for (const entry of this.contexts.values()) {
      if (
        entry.tenantId === tenantId &&
        (entry.id === id || entry.approvalId === id)
      ) {
        return entry;
      }
    }
    return null;
  }
}

class FakeVerifyService implements VerifyProdService {
  readonly calls: Array<{ method: string; input: unknown }> = [];
  pollOutcome: VerifyProdOutcome = { status: "not_found" };
  stateOutcome: VerifyProdOutcome = { status: "not_found" };

  async poll(input: {
    tenantId: string;
    patchId?: string | null;
    failureId?: string | null;
  }): Promise<VerifyProdOutcome> {
    this.calls.push({ method: "poll", input });
    return this.pollOutcome;
  }

  async getState(
    tenantId: string,
    patchId: string,
  ): Promise<VerifyProdOutcome> {
    this.calls.push({ method: "getState", input: { tenantId, patchId } });
    return this.stateOutcome;
  }
}

function harness() {
  const approvals = new FakeApprovalService();
  const verify = new FakeVerifyService();
  const app = createApp({
    auth: new FakeAuthService(),
    artifacts: new ArtifactStore({ root: artifactsRoot }),
    instances: instancesStub,
    capture: captureStub,
    approval: approvals,
    verifyProd: verify,
  });
  return {
    app,
    approvals,
    verify,
    ownerHeaders: { cookie: `kintsugi_session=${TOKEN_OWNER}` },
    memberHeaders: { cookie: `kintsugi_session=${TOKEN_MEMBER}` },
    tenantBHeaders: { cookie: `kintsugi_session=${TOKEN_B}` },
  };
}

function publishedOutcome(context: ApprovalPatchContext): ApprovalApproveOutcome {
  return {
    status: "published",
    context,
    publish: {
      status: "published",
      workflowId: "wf-42",
      versionId: "v2",
      publishedVersionId: "v2",
      publishedAt: NOW,
      publicationStatus: "published",
    },
    snapshotArtifactId: `snapshot-${PATCH_ID}`,
    snapshotArtifactKey: `tenant/${TENANT_A}/snapshot-${PATCH_ID}`,
    snapshotVersionId: "v1",
  };
}

describe("approval HTTP routes", () => {
  it("returns 401 without a session and 403 for member mutations", async () => {
    const { app, approvals, ownerHeaders, memberHeaders } = harness();
    const unauthorized = await app.request(`/api/patches/${PATCH_ID}/approve`, {
      method: "POST",
    });
    expect(unauthorized.status).toBe(401);
    expect(await unauthorized.json()).toEqual({ error: "unauthorized" });

    const forbidden = await app.request(`/api/patches/${PATCH_ID}/approve`, {
      method: "POST",
      headers: memberHeaders,
    });
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: "forbidden" });
    expect(approvals.calls).toHaveLength(0);

    const memberQueue = await app.request("/api/approvals", {
      headers: memberHeaders,
    });
    expect(memberQueue.status).toBe(200);
    expect(ownerHeaders.cookie).toContain(TOKEN_OWNER);
  });

  it("approves and returns published snapshot/publish fields on aliases", async () => {
    const { app, approvals, ownerHeaders } = harness();
    const context = makeContext();
    approvals.approveOutcome = publishedOutcome(context);
    const response = await app.request(`/api/patches/${PATCH_ID}/approve`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      status: "published",
      patch_status: "published",
      failure_status: "published",
      patch_id: PATCH_ID,
      failure_id: FAILURE_ID,
      snapshot_artifact_key: `tenant/${TENANT_A}/snapshot-${PATCH_ID}`,
      snapshot_artifact_id: `snapshot-${PATCH_ID}`,
      snapshot_version_id: "v1",
      published_version_id: "v2",
      published_at: NOW,
      publication_status: "published",
      message: "patch published",
    });
    expect((body.patch as Record<string, unknown>).status).toBe("published");

    const alias = await app.request(`/api/approvals/${APPROVAL_ID}/approve`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(alias.status).toBe(200);
    expect(approvals.calls.map((call) => call.method)).toEqual([
      "approve",
      "approve",
    ]);
  });

  it("returns 409 JSON with the n8n reason on publish conflict and leaves status unpublished", async () => {
    const { app, approvals, ownerHeaders } = harness();
    approvals.approveOutcome = {
      status: "conflict",
      code: "publish_conflict",
      httpStatus: 409,
      message: "workflow review pending (reason: review_pending)",
      reason: "review_pending",
      detail: "workflow review pending",
      operation: "publish_workflow",
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      context: makeContext({ status: "patch_ready", failureStatus: "patched" }),
    };
    const response = await app.request(`/api/patches/${PATCH_ID}/approve`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(response.status).toBe(409);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      error: "publish_conflict",
      reason: "review_pending",
      patch_id: PATCH_ID,
      failure_id: FAILURE_ID,
      patch_status: "patch_ready",
      status: "patch_ready",
    });
    expect(String(body.message)).toContain("review_pending");
    expect(String(body.message)).toContain("workflow review pending");
  });

  it("maps not-found, upstream, rollback, send-back, and dismiss outcomes", async () => {
    const { app, approvals, ownerHeaders } = harness();
    expect(
      (
        await app.request("/api/patches/not-a-uuid/approve", {
          method: "POST",
          headers: ownerHeaders,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/patches/${PATCH_ID}/approve`, {
          method: "POST",
          headers: ownerHeaders,
        })
      ).status,
    ).toBe(404);

    approvals.approveOutcome = {
      status: "upstream_error",
      code: "publish_failed",
      message: "n8n unreachable",
      httpStatus: 503,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
    };
    const upstream = await app.request(`/api/patches/${PATCH_ID}/approve`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(upstream.status).toBe(502);
    expect(await upstream.json()).toMatchObject({
      error: "publish_failed",
      message: "n8n unreachable",
    });

    approvals.rollbackOutcome = {
      status: "rolled_back",
      context: makeContext({
        status: "rolled_back",
        failureStatus: "rolled_back",
        restoredVersionId: "v1",
        publishedVersionId: "v1",
        rolledBackAt: NOW,
      }),
      publish: {
        status: "rolled_back",
        workflowId: "wf-42",
        restoredVersionId: "v1",
        publishedVersionId: "v1",
        rolledBackAt: NOW,
        publicationStatus: "published",
      },
      snapshotArtifactKey: `tenant/${TENANT_A}/snapshot-${PATCH_ID}`,
      snapshotVersionId: "v1",
    };
    const rollback = await app.request(`/api/patches/${PATCH_ID}/rollback`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(rollback.status).toBe(200);
    expect(await rollback.json()).toMatchObject({
      ok: true,
      status: "rolled_back",
      patch_status: "rolled_back",
      failure_status: "rolled_back",
      restored_version_id: "v1",
      published_version_id: "v1",
      rolled_back_at: NOW,
    });

    approvals.sendBackOutcome = {
      status: "sent_back",
      context: makeContext({ status: "sent_back", approvalStatus: "sent_back" }),
    };
    const sentBack = await app.request(
      `/api/patches/${PATCH_ID}/request-changes`,
      {
        method: "POST",
        headers: { ...ownerHeaders, "content-type": "application/json" },
        body: JSON.stringify({ message: "add a test" }),
      },
    );
    expect(sentBack.status).toBe(200);
    expect(await sentBack.json()).toMatchObject({
      ok: true,
      status: "sent_back",
      patch_status: "sent_back",
    });
    const sendBackCall = approvals.calls.find((call) => call.method === "sendBack");
    expect(sendBackCall?.input).toMatchObject({ message: "add a test" });

    approvals.dismissOutcome = {
      status: "dismissed",
      context: makeContext({
        status: "dismissed",
        failureStatus: "dismissed",
        approvalStatus: "dismissed",
      }),
    };
    const dismissed = await app.request(`/api/approvals/${APPROVAL_ID}/dismiss`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(dismissed.status).toBe(200);
    expect(await dismissed.json()).toMatchObject({
      ok: true,
      status: "dismissed",
      patch_status: "dismissed",
      failure_status: "dismissed",
    });
  });

  it("reports persisted rollback timestamps on success and repeated-rollback conflicts", async () => {
    const { app, approvals, ownerHeaders } = harness();
    const persistedAt = "2026-03-05T10:20:00.000Z";
    const transientAt = "2026-03-05T10:30:00.000Z";
    approvals.rollbackOutcome = {
      status: "rolled_back",
      context: makeContext({
        status: "rolled_back",
        failureStatus: "rolled_back",
        approvalStatus: "rolled_back",
        restoredVersionId: "v1",
        publishedVersionId: "v1",
        rolledBackAt: persistedAt,
      }),
      publish: {
        status: "rolled_back",
        workflowId: "wf-42",
        restoredVersionId: "v1",
        publishedVersionId: "v1",
        rolledBackAt: transientAt,
        publicationStatus: "published",
      },
      snapshotArtifactKey: `tenant/${TENANT_A}/snapshot-${PATCH_ID}`,
      snapshotVersionId: "v1",
    };
    const success = await app.request(`/api/patches/${PATCH_ID}/rollback`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(success.status).toBe(200);
    expect(await success.json()).toMatchObject({
      ok: true,
      status: "rolled_back",
      rolled_back_at: persistedAt,
    });

    approvals.rollbackOutcome = {
      status: "conflict",
      code: "invalid_status",
      httpStatus: 409,
      message: `patch ${PATCH_ID} cannot be rolled back from status rolled_back`,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      context: makeContext({
        status: "rolled_back",
        failureStatus: "rolled_back",
        approvalStatus: "rolled_back",
        rolledBackAt: persistedAt,
      }),
    };
    const repeated = await app.request(`/api/patches/${PATCH_ID}/rollback`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(repeated.status).toBe(409);
    expect(await repeated.json()).toMatchObject({
      error: "invalid_status",
      patch_status: "rolled_back",
      rolled_back_at: persistedAt,
    });
  });

  it("sends patches back through both reject aliases with body forwarding and error mapping", async () => {
    const { app, approvals, ownerHeaders, memberHeaders } = harness();
    for (const path of [
      `/api/patches/${PATCH_ID}/reject`,
      `/api/approvals/${APPROVAL_ID}/reject`,
    ]) {
      const unauthorized = await app.request(path, { method: "POST" });
      expect(unauthorized.status, path).toBe(401);
      expect(await unauthorized.json()).toEqual({ error: "unauthorized" });
      const forbidden = await app.request(path, {
        method: "POST",
        headers: memberHeaders,
      });
      expect(forbidden.status, path).toBe(403);
      expect(await forbidden.json()).toEqual({ error: "forbidden" });
    }
    expect(approvals.calls).toHaveLength(0);

    approvals.sendBackOutcome = {
      status: "sent_back",
      context: makeContext({
        status: "sent_back",
        failureStatus: "diagnosed",
        approvalStatus: "sent_back",
      }),
    };
    const ok = await app.request(`/api/patches/${PATCH_ID}/reject`, {
      method: "POST",
      headers: { ...ownerHeaders, "content-type": "application/json" },
      body: JSON.stringify({ reason: "unsafe", message: "do not publish" }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      ok: true,
      status: "sent_back",
      patch_status: "sent_back",
      failure_status: "diagnosed",
      patch_id: PATCH_ID,
      failure_id: FAILURE_ID,
      message: "patch sent back for changes",
    });
    expect(approvals.calls[0]).toEqual({
      method: "sendBack",
      input: {
        tenantId: TENANT_A,
        patchId: PATCH_ID,
        actor: USER_A,
        reason: "unsafe",
        message: "do not publish",
      },
    });

    const alias = await app.request(`/api/approvals/${APPROVAL_ID}/reject`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(alias.status).toBe(200);
    expect(approvals.calls[1]?.method).toBe("sendBack");

    const malformed = await app.request(`/api/patches/${PATCH_ID}/reject`, {
      method: "POST",
      headers: { ...ownerHeaders, "content-type": "application/json" },
      body: "{bad",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "invalid_request" });

    const malformedId = await app.request("/api/patches/not-a-uuid/reject", {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(malformedId.status).toBe(404);
    expect(await malformedId.json()).toEqual({ error: "not_found" });

    approvals.sendBackOutcome = { status: "not_found" };
    const missing = await app.request(
      "/api/patches/99999999-9999-4999-8999-999999999991/reject",
      { method: "POST", headers: ownerHeaders },
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });

    approvals.sendBackOutcome = {
      status: "conflict",
      code: "invalid_status",
      httpStatus: 409,
      message: `patch ${PATCH_ID} cannot be sent back from status published`,
      patchId: PATCH_ID,
      failureId: FAILURE_ID,
      context: makeContext({ status: "published" }),
    };
    const conflict = await app.request(`/api/patches/${PATCH_ID}/reject`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({
      error: "invalid_status",
      status: "published",
      patch_status: "published",
      failure_status: "published",
      patch_id: PATCH_ID,
      failure_id: FAILURE_ID,
    });
  });

  it("keeps terminal and published statuses out of the awaiting-decision queue", async () => {
    const { app, approvals, ownerHeaders } = harness();
    const awaitingId = "99999999-9999-4999-8999-999999999901";
    const readyId = "99999999-9999-4999-8999-999999999902";
    const sentBackId = "99999999-9999-4999-8999-999999999903";
    const dismissedId = "99999999-9999-4999-8999-999999999904";
    approvals.contexts.set(
      awaitingId,
      makeContext({
        id: awaitingId,
        approvalId: null,
        status: "awaiting_approval",
      }),
    );
    approvals.contexts.set(
      readyId,
      makeContext({ id: readyId, approvalId: null, status: "patch_ready" }),
    );
    approvals.contexts.set(
      sentBackId,
      makeContext({ id: sentBackId, approvalId: null, status: "sent_back" }),
    );
    approvals.contexts.set(
      dismissedId,
      makeContext({ id: dismissedId, approvalId: null, status: "dismissed" }),
    );
    approvals.contexts.set(PATCH_ID, makeContext());

    const response = await app.request("/api/approvals", {
      headers: ownerHeaders,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      approvals: Array<{ patch_id: string; status: string }>;
      queue: Array<{ patch_id: string; status: string }>;
    };
    const queueIds = body.queue.map((entry) => entry.patch_id);
    expect(queueIds).toEqual(expect.arrayContaining([awaitingId, readyId]));
    expect(queueIds).not.toContain(sentBackId);
    expect(queueIds).not.toContain(dismissedId);
    expect(queueIds).not.toContain(PATCH_ID);
    expect(
      body.queue.every((entry) =>
        ["patch_ready", "awaiting_approval", "approved", "patched"].includes(
          entry.status,
        ),
      ),
    ).toBe(true);
    const allIds = body.approvals.map((entry) => entry.patch_id);
    expect(allIds).toEqual(
      expect.arrayContaining([
        awaitingId,
        readyId,
        sentBackId,
        dismissedId,
        PATCH_ID,
      ]),
    );
  });

  it("serializes diagnosis, evidence, and the full replay report across approval routes", async () => {
    const { app, approvals, ownerHeaders } = harness();
    const assertion = {
      name: "failing_node_succeeds",
      type: "failing_node_succeeds",
      passed: true,
      message: "HTTP Request recovered",
    };
    const evidence = {
      kind: "node_error",
      node: "HTTP Request",
      path: "nodes.HTTP Request.parameters.url",
      quote: "HTTP 503 Service Unavailable",
    };
    approvals.contexts.set(
      PATCH_ID,
      makeContext({
        diagnosis: {
          id: "diagnosis-1",
          tenantId: TENANT_A,
          failureId: FAILURE_ID,
          failureClass: "upstream_http",
          summary: "Upstream returned 503",
          rootCause: "Upstream endpoint unavailable",
          confidence: 0.91,
          ruleHits: ["http_5xx"],
          evidence: [evidence],
          model: "rules",
          mode: "rules",
          affectedNodes: ["HTTP Request"],
          recommendedFix: "Add retry with backoff.",
          complex: false,
          createdAt: NOW,
        },
        latestReplay: {
          id: "replay-1",
          tenantId: TENANT_A,
          failureId: FAILURE_ID,
          patchId: PATCH_ID,
          status: "passed",
          runnerType: "runner",
          assertions: [assertion],
          outcome: "passed",
          mockedCalls: 1,
          violations: 0,
          logsObjectKey: `tenant/${TENANT_A}/replay-logs-1`,
          durationMs: 250,
          startedAt: NOW,
          completedAt: NOW,
          result: {},
          createdAt: NOW,
        },
      }),
    );
    const expectedReplay = {
      id: "replay-1",
      status: "passed",
      outcome: "passed",
      runner_type: "runner",
      mocked_calls: 1,
      violations: 0,
      duration_ms: 250,
      assertions: [assertion],
    };
    const expected = {
      diagnosis: {
        id: "diagnosis-1",
        failure_class: "upstream_http",
        root_cause: "Upstream endpoint unavailable",
        rule_hits: ["http_5xx"],
      },
      evidence: [evidence],
      replay: expectedReplay,
      latest_replay: expectedReplay,
      replay_report: expectedReplay,
      assertions: [assertion],
    };

    const list = await app.request("/api/approvals", { headers: ownerHeaders });
    expect(list.status).toBe(200);
    const body = (await list.json()) as Record<string, unknown>;
    const entry = (body.approvals as Array<Record<string, unknown>>)[0]!;
    expect(entry).toMatchObject({ risk_level: "low", ...expected });
    expect((entry.patch as Record<string, unknown>).diagnosis_id).toBe(
      "diagnosis-1",
    );
    expect(entry.validation).toMatchObject({ valid: true, status: "valid" });
    const detail = await app.request(`/api/patches/${PATCH_ID}`, {
      headers: ownerHeaders,
    });
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ ...expected, valid: true, validation: { valid: true }, validation_result: { valid: true } });
  });

  it("lists the approval queue and resolves patch/approval detail with tenant isolation", async () => {
    const { app, approvals, ownerHeaders, tenantBHeaders } = harness();
    approvals.contexts.set(PATCH_ID, makeContext());
    const list = await app.request("/api/approvals", { headers: ownerHeaders });
    expect(list.status).toBe(200);
    const body = (await list.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.approvals)).toBe(true);
    expect(Array.isArray(body.queue)).toBe(true);
    expect((body.approvals as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: APPROVAL_ID,
      patch_id: PATCH_ID,
      failure_id: FAILURE_ID,
      status: "published",
      snapshot_artifact_key: `tenant/${TENANT_A}/snapshot-${PATCH_ID}`,
      replay_outcome: "passed",
    });

    const byPatch = await app.request(`/api/patches/${PATCH_ID}`, {
      headers: ownerHeaders,
    });
    expect(byPatch.status).toBe(200);
    expect(await byPatch.json()).toMatchObject({
      patch_id: PATCH_ID,
      status: "published",
    });
    const byApproval = await app.request(`/api/approvals/${APPROVAL_ID}`, {
      headers: ownerHeaders,
    });
    expect(byApproval.status).toBe(200);
    const otherTenant = await app.request(`/api/patches/${PATCH_ID}`, {
      headers: tenantBHeaders,
    });
    expect(otherTenant.status).toBe(404);
    expect(
      (await app.request(`/api/patches/${PATCH_ID}`, { headers: ownerHeaders }))
        .status,
    ).toBe(200);
  });
});

function verifyContext(
  overrides: Partial<VerifyProdContext> = {},
): VerifyProdContext {
  return {
    ...makeContext(),
    failureExecutionId: "exec-original",
    failureCreatedAt: "2026-03-05T09:00:00.000Z",
    ...overrides,
  };
}

describe("verify-prod HTTP routes", () => {
  function verifiedOutcome(): VerifyProdOutcome {
    const context = verifyContext({
      status: "verified",
      failureStatus: "verified",
      verifiedAt: "2026-03-05T10:02:00.000Z",
      verifiedExecutionId: "exec-new",
      mttrMs: 3_720_000,
    });
    return {
      status: "verified",
      context,
      verifiedAt: "2026-03-05T10:02:00.000Z",
      verifiedExecutionId: "exec-new",
      executionId: "exec-new",
      mttrMs: 3_720_000,
      mttrSeconds: 3720,
      alreadyVerified: false,
      message: "verified",
    };
  }

  it("requires auth and returns verified/pending state shapes", async () => {
    const { app, verify, ownerHeaders, memberHeaders } = harness();
    const unauthorized = await app.request(`/api/patches/${PATCH_ID}/verify`, {
      method: "POST",
    });
    expect(unauthorized.status).toBe(401);
    const forbidden = await app.request(`/api/patches/${PATCH_ID}/verify`, {
      method: "POST",
      headers: memberHeaders,
    });
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: "forbidden" });
    expect(verify.calls).toHaveLength(0);

    verify.pollOutcome = verifiedOutcome();
    const verified = await app.request(`/api/patches/${PATCH_ID}/verify`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({
      ok: true,
      status: "verified",
      patch_status: "verified",
      failure_status: "verified",
      verified: true,
      execution_id: "exec-new",
      verified_execution_id: "exec-new",
      mttr_ms: 3_720_000,
      mttr_seconds: 3720,
      verified_at: "2026-03-05T10:02:00.000Z",
      patch_id: PATCH_ID,
      failure_id: FAILURE_ID,
    });

    verify.pollOutcome = {
      status: "pending",
      context: verifyContext({ status: "published", failureStatus: "published" }),
      expired: false,
      message: "no successful post-publish execution yet",
    };
    const pending = await app.request(`/api/verify-prod/${PATCH_ID}`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(pending.status).toBe(200);
    expect(await pending.json()).toMatchObject({
      ok: true,
      status: "pending",
      patch_status: "published",
      verified: false,
      mttr_ms: null,
      verified_at: null,
    });

    const bodyForm = await app.request("/api/verify-prod", {
      method: "POST",
      headers: { ...ownerHeaders, "content-type": "application/json" },
      body: JSON.stringify({ patch_id: PATCH_ID }),
    });
    expect(bodyForm.status).toBe(200);
    expect(verify.calls[verify.calls.length - 1]?.input).toMatchObject({
      tenantId: TENANT_A,
      patchId: PATCH_ID,
    });
  });

  it("maps not-found, conflict, upstream, and GET verification state", async () => {
    const { app, verify, ownerHeaders } = harness();
    verify.pollOutcome = { status: "not_found" };
    expect(
      (
        await app.request(`/api/patches/${PATCH_ID}/verify`, {
          method: "POST",
          headers: ownerHeaders,
        })
      ).status,
    ).toBe(404);

    verify.pollOutcome = {
      status: "conflict",
      code: "invalid_status",
      message: "patch is not published",
      currentStatus: "patch_ready",
      context: verifyContext({ status: "patch_ready", failureStatus: "patched" }),
    };
    const conflict = await app.request(`/api/patches/${PATCH_ID}/verify-poll`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({
      error: "invalid_status",
      message: "patch is not published",
      patch_status: "patch_ready",
    });

    verify.pollOutcome = {
      status: "upstream_error",
      message: "n8n timeout",
      detail: "timed out",
      httpStatus: 504,
    };
    const upstream = await app.request(`/api/patches/${PATCH_ID}/verify`, {
      method: "POST",
      headers: ownerHeaders,
    });
    expect(upstream.status).toBe(502);
    expect(await upstream.json()).toMatchObject({
      error: "verify_failed",
      message: "n8n timeout",
    });

    verify.stateOutcome = verifiedOutcome();
    const state = await app.request(`/api/patches/${PATCH_ID}/verification`, {
      headers: ownerHeaders,
    });
    expect(state.status).toBe(200);
    expect(await state.json()).toMatchObject({
      status: "verified",
      mttr_ms: 3_720_000,
    });
    expect(verify.calls[verify.calls.length - 1]).toMatchObject({
      method: "getState",
      input: { tenantId: TENANT_A, patchId: PATCH_ID },
    });
  });
});
