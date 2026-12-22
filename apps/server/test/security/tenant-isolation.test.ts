/**
 * Cross-tenant abuse contract (issue #114): tenant B session can never read
 * tenant A failure, patch, artifact, or audit ids (404/403 JSON, never 200),
 * denied mutations leave tenant A state unchanged, and the same guarantees
 * hold over live Postgres with forced RLS at the routes and repositories.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../../src/app.js";
import {
  createApprovalService,
  type ApprovalPatchContext,
  type ApprovalPublishedInput,
  type ApprovalRecordOutcome,
  type ApprovalRejectedInput,
  type ApprovalRepository,
  type ApprovalRolledBackInput,
  type ApprovalSentBackInput,
  type ApprovalDismissedInput,
  type ApprovalService,
  type ApprovalSnapshotInput,
} from "../../src/approvals/index.js";
import { ArtifactStore } from "../../src/artifacts/store.js";
import { createAuditService, type AuditEventRecord } from "../../src/audit/index.js";
import { createAuthService } from "../../src/auth/service.js";
import { hashSessionToken } from "../../src/auth/session.js";
import { resolveDatabaseUrl } from "../../src/config.js";
import { createApprovalRepository } from "../../src/db/approval-repository.js";
import {
  appendAuditEvent,
  createAuditRepository,
} from "../../src/db/audit-repository.js";
import { createAuthRepository } from "../../src/db/auth-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../../src/db/migrate.js";
import { createAdminPool, createPool } from "../../src/db/pool.js";
import { createFailuresRepository } from "../../src/db/repositories/failures.js";
import { createTenant, tenantScope } from "../../src/db/tenant.js";
import {
  createFailureService,
  type FailureDetailData,
  type FailureListFilters,
  type FailureListRow,
  type FailureRepository,
  type FailureService,
  type StatusTransitionInput,
  type StatusTransitionResult,
} from "../../src/failures/index.js";
import {
  APPROVAL_A,
  ARTIFACT_A,
  AUDIT_A,
  AUDIT_B,
  DIAGNOSIS_A,
  FAILURE_A,
  FAILURE_B,
  INSTANCE_A,
  PATCH_A,
  PATCH_B,
  TENANT_A,
  TENANT_B,
  TOKEN_A,
  TOKEN_B,
  TOKEN_MEMBER_A,
  USER_A,
  USER_B,
  createCaptureStub,
  createInstancesStub,
  createSecurityAuth,
  sessionCookie,
} from "./fixtures.js";

const NOW = "2026-03-01T00:00:00.000Z";
const tempRoots: string[] = [];
afterAll(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function failureDetail(): FailureDetailData {
  return {
    id: FAILURE_A,
    tenantId: TENANT_A,
    instanceId: INSTANCE_A,
    workflowId: "wf-a",
    executionId: "exec-a",
    status: "new",
    artifactKey: `tenant/${TENANT_A}/${FAILURE_A}`,
    payloadObjectKey: null,
    timeline: [],
    timelineObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    errorMessage: "boom",
    payload: { error: "boom" },
    captureCompletedAt: null,
    patchRefusalReason: null,
    createdAt: NOW,
    updatedAt: NOW,
    diagnosis: null,
    patches: [],
    replays: [],
    auditEvents: [],
    traces: [],
  };
}

class MemoryFailureRepository implements FailureRepository {
  readonly records = new Map<string, FailureDetailData>();
  readonly transitions: StatusTransitionInput[] = [];

  add(detail: FailureDetailData): void {
    this.records.set(detail.id, detail);
  }

  async list(
    tenantId: string,
    _filters: FailureListFilters,
  ): Promise<FailureListRow[]> {
    return [...this.records.values()]
      .filter((record) => record.tenantId === tenantId)
      .map((record) => ({
        ...record,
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
    const record = this.records.get(input.failureId);
    if (record === undefined || record.tenantId !== input.tenantId) {
      return { status: "not_found" };
    }
    const updated: FailureDetailData = {
      ...record,
      status: input.nextStatus,
      updatedAt: NOW,
    };
    this.records.set(input.failureId, updated);
    return { status: "ok", failure: updated };
  }
}

function approvalContext(
  overrides: Partial<ApprovalPatchContext> = {},
): ApprovalPatchContext {
  return {
    id: PATCH_A,
    tenantId: TENANT_A,
    failureId: FAILURE_A,
    instanceId: INSTANCE_A,
    workflowId: "wf-a",
    status: "patch_ready",
    failureStatus: "diagnosed",
    patch: { ops: [], diff: null, changed_nodes: [] },
    riskLevel: "low",
    failurePayload: { error: "boom" },
    payloadObjectKey: null,
    executionObjectKey: null,
    workflowObjectKey: null,
    approvalId: APPROVAL_A,
    approvalStatus: "awaiting_approval",
    decidedBy: null,
    decidedAt: null,
    diagnosis: null,
    latestReplay: null,
    snapshotArtifactKey: null,
    snapshotVersionId: null,
    publishedVersionId: null,
    publishedAt: null,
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

class MemoryApprovalRepository implements ApprovalRepository {
  readonly contexts = new Map<string, ApprovalPatchContext>();

  add(context: ApprovalPatchContext): void {
    this.contexts.set(context.id, context);
  }

  async findPatchContext(
    tenantId: string,
    patchId: string,
  ): Promise<ApprovalPatchContext | null> {
    const context = this.contexts.get(patchId);
    if (context === undefined || context.tenantId !== tenantId) return null;
    return { ...context };
  }

  async findByApprovalId(
    tenantId: string,
    approvalId: string,
  ): Promise<ApprovalPatchContext | null> {
    for (const context of this.contexts.values()) {
      if (context.tenantId === tenantId && context.approvalId === approvalId) {
        return { ...context };
      }
    }
    return null;
  }

  async listQueue(tenantId: string): Promise<ApprovalPatchContext[]> {
    return [...this.contexts.values()]
      .filter((context) => context.tenantId === tenantId)
      .map((context) => ({ ...context }));
  }

  async recordSnapshot(
    input: ApprovalSnapshotInput,
  ): Promise<ApprovalRecordOutcome> {
    const context = await this.findPatchContext(input.tenantId, input.patchId);
    if (context === null) return { status: "not_found" };
    const updated: ApprovalPatchContext = {
      ...context,
      snapshotArtifactKey: input.snapshotArtifactKey,
      snapshotVersionId: input.snapshotVersionId,
      updatedAt: NOW,
    };
    this.contexts.set(updated.id, updated);
    return { status: "ok", context: updated };
  }

  async recordPublishConflict(): Promise<void> {}

  async recordPublishFailure(): Promise<void> {}

  private async finish(
    tenantId: string,
    patchId: string,
    status: string,
  ): Promise<ApprovalRecordOutcome> {
    const context = await this.findPatchContext(tenantId, patchId);
    if (context === null) return { status: "not_found" };
    const updated: ApprovalPatchContext = {
      ...context,
      status,
      updatedAt: NOW,
    };
    this.contexts.set(updated.id, updated);
    return { status: "ok", context: updated };
  }

  async markPublished(
    input: ApprovalPublishedInput,
  ): Promise<ApprovalRecordOutcome> {
    return this.finish(input.tenantId, input.patchId, "published");
  }

  async markRolledBack(
    input: ApprovalRolledBackInput,
  ): Promise<ApprovalRecordOutcome> {
    return this.finish(input.tenantId, input.patchId, "rolled_back");
  }

  async markSentBack(
    input: ApprovalSentBackInput,
  ): Promise<ApprovalRecordOutcome> {
    return this.finish(input.tenantId, input.patchId, "sent_back");
  }

  async markDismissed(
    input: ApprovalDismissedInput,
  ): Promise<ApprovalRecordOutcome> {
    return this.finish(input.tenantId, input.patchId, "dismissed");
  }

  async markRejected(
    input: ApprovalRejectedInput,
  ): Promise<ApprovalRecordOutcome> {
    return this.finish(input.tenantId, input.patchId, "rejected");
  }
}

function auditEvent(id: string, tenantId: string): AuditEventRecord {
  return {
    id,
    tenant_id: tenantId,
    actor: USER_A,
    action: "status_transition",
    target: `failure:${FAILURE_A}`,
    payload: { failure_id: FAILURE_A, from: "new", to: "diagnosing" },
    before_hash: "a".repeat(64),
    after_hash: "b".repeat(64),
    prev_hash: "0".repeat(64),
    hash: "c".repeat(64),
    created_at: NOW,
  };
}

class MemoryAuditRepository {
  readonly eventsByTenant = new Map<string, AuditEventRecord[]>();

  async list(tenantId: string): Promise<AuditEventRecord[]> {
    return [...(this.eventsByTenant.get(tenantId) ?? [])];
  }

  async listForVerify(tenantId: string): Promise<AuditEventRecord[]> {
    return [...(this.eventsByTenant.get(tenantId) ?? [])].reverse();
  }
}

function makeRouteHarness() {
  const root = mkdtempSync(join(tmpdir(), "kintsugi-security-tenant-"));
  tempRoots.push(root);
  const artifacts = new ArtifactStore({ root });
  artifacts.store({
    tenantId: TENANT_A,
    id: ARTIFACT_A,
    data: JSON.stringify({ tenant: "a" }),
    contentType: "application/json",
  });
  const failureRepository = new MemoryFailureRepository();
  failureRepository.add(failureDetail());
  const approvalRepository = new MemoryApprovalRepository();
  approvalRepository.add(approvalContext());
  const auditRepository = new MemoryAuditRepository();
  auditRepository.eventsByTenant.set(TENANT_A, [auditEvent(AUDIT_A, TENANT_A)]);
  auditRepository.eventsByTenant.set(TENANT_B, [auditEvent(AUDIT_B, TENANT_B)]);
  const approvals = createApprovalService({
    repository: approvalRepository,
    resolveClient: () => null,
  });
  const audit = createAuditService({ repository: auditRepository });
  const app = createApp({
    auth: createSecurityAuth(),
    artifacts,
    instances: createInstancesStub(),
    capture: createCaptureStub(),
    failures: createFailureService({ repository: failureRepository }),
    approval: approvals,
    audit,
  });
  return {
    app,
    artifacts,
    failureRepository,
    approvalRepository,
    approvals,
    audit,
  };
}

function expectDeniedJson(res: Response, label: string): void {
  expect(res.status, label).not.toBe(200);
  expect([403, 404], label).toContain(res.status);
  expect(res.headers.get("content-type"), label).toContain("application/json");
}

describe("cross-tenant reads and mutations through the API", () => {
  it("lets tenant A read its own failure, patch, artifact, and audit list", async () => {
    const { app } = makeRouteHarness();
    const headers = sessionCookie(TOKEN_A);

    const failure = await app.request(`/api/failures/${FAILURE_A}`, { headers });
    expect(failure.status).toBe(200);
    expect(await failure.json()).toMatchObject({
      id: FAILURE_A,
      tenant_id: TENANT_A,
    });

    const traces = await app.request(`/api/failures/${FAILURE_A}/traces`, {
      headers,
    });
    expect(traces.status).toBe(200);

    const patch = await app.request(`/api/patches/${PATCH_A}`, { headers });
    expect(patch.status).toBe(200);
    expect(await patch.json()).toMatchObject({
      patch_id: PATCH_A,
      tenant_id: TENANT_A,
    });

    const artifact = await app.request(`/api/artifacts/${ARTIFACT_A}`, {
      headers,
    });
    expect(artifact.status).toBe(200);
    expect(await artifact.text()).toBe(JSON.stringify({ tenant: "a" }));

    const audit = await app.request("/api/audit", { headers });
    expect(audit.status).toBe(200);
    const events = ((await audit.json()) as { events: Array<{ id: string }> })
      .events;
    expect(events.map((event) => event.id)).toContain(AUDIT_A);
    expect(events.map((event) => event.id)).not.toContain(AUDIT_B);
  });

  it("returns 404/403 JSON and never 200 when tenant B requests tenant A resources", async () => {
    const { app } = makeRouteHarness();
    const headers = sessionCookie(TOKEN_B);
    const paths = [
      `/api/failures/${FAILURE_A}`,
      `/api/failures/${FAILURE_A}/traces`,
      `/api/failures/${FAILURE_A}/llm-traces`,
      `/api/patches/${PATCH_A}`,
      `/api/approvals/${PATCH_A}`,
      `/api/approvals/${APPROVAL_A}`,
      `/api/artifacts/${ARTIFACT_A}`,
      `/api/audit/${AUDIT_A}`,
    ];
    for (const path of paths) {
      const res = await app.request(path, { headers });
      expectDeniedJson(res, path);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toHaveProperty("error");
    }

    const audit = await app.request("/api/audit", { headers });
    expect(audit.status).toBe(200);
    const events = (
      (await audit.json()) as {
        events: Array<{ id: string; tenant_id: string }>;
      }
    ).events;
    expect(events.map((event) => event.id)).not.toContain(AUDIT_A);
    expect(events.map((event) => event.id)).toContain(AUDIT_B);
    expect(events.every((event) => event.tenant_id === TENANT_B)).toBe(true);
  });

  it("denies tenant B cross-tenant failure and approval mutations without changing state", async () => {
    const { app, failureRepository, approvals } = makeRouteHarness();
    const headers = sessionCookie(TOKEN_B);
    const attempts: Array<{
      path: string;
      method: string;
      body?: string;
    }> = [
      { path: `/api/failures/${FAILURE_A}/dismiss`, method: "POST" },
      {
        path: `/api/failures/${FAILURE_A}/transition`,
        method: "POST",
        body: JSON.stringify({ status: "dismissed" }),
      },
      { path: `/api/patches/${PATCH_A}/approve`, method: "POST" },
      { path: `/api/approvals/${APPROVAL_A}/dismiss`, method: "POST" },
      { path: `/api/patches/${PATCH_A}/reject`, method: "POST" },
      { path: `/api/approvals/${APPROVAL_A}/reject`, method: "POST" },
    ];
    for (const attempt of attempts) {
      const res = await app.request(attempt.path, {
        method: attempt.method,
        headers:
          attempt.body === undefined
            ? headers
            : { ...headers, "content-type": "application/json" },
        ...(attempt.body === undefined ? {} : { body: attempt.body }),
      });
      expectDeniedJson(res, attempt.path);
      expect(await res.json()).toHaveProperty("error");
    }

    const failure = await failureRepository.findDetail(TENANT_A, FAILURE_A);
    expect(failure?.status).toBe("new");
    expect(failureRepository.transitions).toHaveLength(0);
    const approval = await approvals.get(TENANT_A, PATCH_A);
    expect(approval?.status).toBe("patch_ready");
  });

  it("forbids a tenant member from approving while allowing own reads", async () => {
    const { app } = makeRouteHarness();
    const headers = sessionCookie(TOKEN_MEMBER_A);
    const read = await app.request(`/api/failures/${FAILURE_A}`, { headers });
    expect(read.status).toBe(200);
    const approve = await app.request(`/api/patches/${PATCH_A}/approve`, {
      method: "POST",
      headers,
    });
    expect(approve.status).toBe(403);
    expect(await approve.json()).toEqual({ error: "forbidden" });
  });
});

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

const DIAGNOSIS_B = "77777777-2222-4222-8222-777777777777";

describeLive("cross-tenant isolation against live Postgres RLS", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_sec_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let artifactsRoot = "";
  let artifacts: ArtifactStore;
  let liveApp: ReturnType<typeof createApp>;
  let failuresService: FailureService;
  let approvalService: ApprovalService;
  let auditService: ReturnType<typeof createAuditService>;
  let tenantA = "";
  let tenantB = "";
  let eventAId = "";
  let eventBId = "";

  async function seedSession(
    tenantId: string,
    userId: string,
    email: string,
    token: string,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO users (id, tenant_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, 'owner', NULL)`,
        [userId, tenantId, email, "Security Live"],
      );
      await client.query(
        `INSERT INTO sessions (tenant_id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [
          tenantId,
          userId,
          hashSessionToken(token),
          new Date(Date.now() + 3600_000),
        ],
      );
    });
  }

  async function seedFailureBundle(input: {
    tenantId: string;
    failureId: string;
    diagnosisId: string;
    patchId: string;
    approvalId: string | null;
  }): Promise<void> {
    await tenantScope(applicationPool!, input.tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, workflow_id, execution_id, status, payload,
           error_message, artifact_key, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, 'new', $5::jsonb, $6, $7, $8::timestamptz, $8::timestamptz)`,
        [
          input.failureId,
          input.tenantId,
          `wf-${input.failureId}`,
          `exec-${input.failureId}`,
          JSON.stringify({ error: "seeded failure" }),
          "seeded failure",
          `tenant/${input.tenantId}/${input.failureId}`,
          "2026-01-02T03:04:05.000Z",
        ],
      );
      await client.query(
        `INSERT INTO diagnoses (
           id, tenant_id, failure_id, failure_class, summary, root_cause,
           confidence, rule_hits, evidence, model, mode, affected_nodes,
           recommended_fix, complex, created_at
         ) VALUES (
           $1, $2, $3, 'unknown', 'seed diagnosis', 'seed root cause',
           0.5, '[]'::jsonb, '[]'::jsonb, 'mock', 'mock', '[]'::jsonb,
           'seed fix', false, $4::timestamptz
         )`,
        [
          input.diagnosisId,
          input.tenantId,
          input.failureId,
          "2026-01-02T03:04:06.000Z",
        ],
      );
      await client.query(
        `INSERT INTO patches (
           id, tenant_id, failure_id, diagnosis_id, status, risk_level, patch,
           created_at, updated_at
         ) VALUES ($1, $2, $3, $4, 'patch_ready', 'low', $5::jsonb, $6::timestamptz, $6::timestamptz)`,
        [
          input.patchId,
          input.tenantId,
          input.failureId,
          input.diagnosisId,
          JSON.stringify({ ops: [], diff: null, changed_nodes: [] }),
          "2026-01-02T03:04:07.000Z",
        ],
      );
      if (input.approvalId !== null) {
        await client.query(
          `INSERT INTO approvals (
             id, tenant_id, failure_id, patch_id, status, created_at
           ) VALUES ($1, $2, $3, $4, 'awaiting_approval', $5::timestamptz)`,
          [
            input.approvalId,
            input.tenantId,
            input.failureId,
            input.patchId,
            "2026-01-02T03:04:08.000Z",
          ],
        );
      }
    });
  }

  beforeAll(async () => {
    baseAdminPool = createAdminPool(baseDatabaseUrl, { max: 1 });
    await baseAdminPool.query(`CREATE DATABASE ${databaseName}`);

    const testUrl = new URL(baseDatabaseUrl);
    testUrl.pathname = `/${databaseName}`;
    const testUrlText = testUrl.toString();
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
    const createdA = await createTenant(admin, {
      name: "Security Tenant A",
      slug: `security-a-${suffix}`,
    });
    const createdB = await createTenant(admin, {
      name: "Security Tenant B",
      slug: `security-b-${suffix}`,
    });
    tenantA = createdA.id;
    tenantB = createdB.id;

    await seedSession(
      tenantA,
      USER_A,
      `security-a-${suffix}@example.test`,
      TOKEN_A,
    );
    await seedSession(
      tenantB,
      USER_B,
      `security-b-${suffix}@example.test`,
      TOKEN_B,
    );
    await seedFailureBundle({
      tenantId: tenantA,
      failureId: FAILURE_A,
      diagnosisId: DIAGNOSIS_A,
      patchId: PATCH_A,
      approvalId: APPROVAL_A,
    });
    await seedFailureBundle({
      tenantId: tenantB,
      failureId: FAILURE_B,
      diagnosisId: DIAGNOSIS_B,
      patchId: PATCH_B,
      approvalId: null,
    });

    await tenantScope(applicationPool, tenantA).run(async (client) => {
      const event = await appendAuditEvent(client, {
        tenantId: tenantA,
        actor: USER_A,
        action: "status_transition",
        payload: {
          failure_id: FAILURE_A,
          from: "new",
          to: "diagnosing",
          stage: "diagnosis",
        },
      });
      eventAId = event.id;
    });
    await tenantScope(applicationPool, tenantB).run(async (client) => {
      const event = await appendAuditEvent(client, {
        tenantId: tenantB,
        actor: USER_B,
        action: "status_transition",
        payload: {
          failure_id: FAILURE_B,
          from: "new",
          to: "diagnosing",
          stage: "diagnosis",
        },
      });
      eventBId = event.id;
    });

    artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-security-tenant-live-"));
    artifacts = new ArtifactStore({ root: artifactsRoot });
    artifacts.store({
      tenantId: tenantA,
      id: ARTIFACT_A,
      data: "tenant-a-secret",
      contentType: "text/plain",
    });

    failuresService = createFailureService({
      repository: createFailuresRepository(applicationPool),
    });
    approvalService = createApprovalService({
      repository: createApprovalRepository(applicationPool),
      resolveClient: () => null,
    });
    auditService = createAuditService({
      repository: createAuditRepository(applicationPool),
    });
    liveApp = createApp({
      auth: createAuthService({
        repository: createAuthRepository(applicationPool),
      }),
      artifacts,
      instances: createInstancesStub(),
      capture: createCaptureStub(),
      failures: failuresService,
      approval: approvalService,
      audit: auditService,
    });
  }, 60_000);

  afterAll(async () => {
    if (applicationPool !== undefined) {
      await applicationPool.end().catch(() => undefined);
    }
    if (adminPool !== undefined) {
      await adminPool.end().catch(() => undefined);
    }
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

  it("isolates failure, patch, artifact, and audit reads and mutations through the live API", async () => {
    const headersA = sessionCookie(TOKEN_A);
    const headersB = sessionCookie(TOKEN_B);

    const failureA = await liveApp.request(`/api/failures/${FAILURE_A}`, {
      headers: headersA,
    });
    expect(failureA.status).toBe(200);
    expect(await failureA.json()).toMatchObject({
      id: FAILURE_A,
      tenant_id: tenantA,
    });

    const tracesA = await liveApp.request(`/api/failures/${FAILURE_A}/traces`, {
      headers: headersA,
    });
    expect(tracesA.status).toBe(200);

    const patchA = await liveApp.request(`/api/patches/${PATCH_A}`, {
      headers: headersA,
    });
    expect(patchA.status).toBe(200);
    expect(await patchA.json()).toMatchObject({
      patch_id: PATCH_A,
      tenant_id: tenantA,
    });

    const artifactA = await liveApp.request(`/api/artifacts/${ARTIFACT_A}`, {
      headers: headersA,
    });
    expect(artifactA.status).toBe(200);
    expect(await artifactA.text()).toBe("tenant-a-secret");

    const auditA = await liveApp.request("/api/audit", { headers: headersA });
    expect(auditA.status).toBe(200);
    const eventsA = (
      (await auditA.json()) as { events: Array<{ id: string }> }
    ).events;
    expect(eventsA.map((event) => event.id)).toContain(eventAId);
    expect(eventsA.map((event) => event.id)).not.toContain(eventBId);

    const deniedPaths = [
      `/api/failures/${FAILURE_A}`,
      `/api/failures/${FAILURE_A}/traces`,
      `/api/patches/${PATCH_A}`,
      `/api/approvals/${PATCH_A}`,
      `/api/approvals/${APPROVAL_A}`,
      `/api/artifacts/${ARTIFACT_A}`,
      `/api/audit/${eventAId}`,
    ];
    for (const path of deniedPaths) {
      const res = await liveApp.request(path, { headers: headersB });
      expectDeniedJson(res, path);
      expect(await res.json()).toHaveProperty("error");
    }

    const auditB = await liveApp.request("/api/audit", { headers: headersB });
    expect(auditB.status).toBe(200);
    const eventsB = (
      (await auditB.json()) as {
        events: Array<{ id: string; tenant_id: string }>;
      }
    ).events;
    expect(eventsB.map((event) => event.id)).not.toContain(eventAId);
    expect(eventsB.map((event) => event.id)).toContain(eventBId);
    expect(eventsB.every((event) => event.tenant_id === tenantB)).toBe(true);

    const mutationAttempts: Array<{
      path: string;
      body?: string;
    }> = [
      { path: `/api/failures/${FAILURE_A}/dismiss` },
      {
        path: `/api/failures/${FAILURE_A}/transition`,
        body: JSON.stringify({ status: "dismissed" }),
      },
      { path: `/api/patches/${PATCH_A}/approve` },
      { path: `/api/approvals/${APPROVAL_A}/dismiss` },
    ];
    for (const attempt of mutationAttempts) {
      const res = await liveApp.request(attempt.path, {
        method: "POST",
        headers:
          attempt.body === undefined
            ? headersB
            : { ...headersB, "content-type": "application/json" },
        ...(attempt.body === undefined ? {} : { body: attempt.body }),
      });
      expectDeniedJson(res, attempt.path);
      expect(await res.json()).toHaveProperty("error");
    }

    const failureAfter = await liveApp.request(`/api/failures/${FAILURE_A}`, {
      headers: headersA,
    });
    expect(failureAfter.status).toBe(200);
    expect(((await failureAfter.json()) as { status: string }).status).toBe("new");
    const patchAfter = await liveApp.request(`/api/patches/${PATCH_A}`, {
      headers: headersA,
    });
    expect(patchAfter.status).toBe(200);
    expect(((await patchAfter.json()) as { status: string }).status).toBe(
      "patch_ready",
    );
  });

  it("blocks cross-tenant reads at repositories and the artifact store under RLS", async () => {
    expect(await failuresService.detail(tenantB, FAILURE_A)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await approvalService.get(tenantB, PATCH_A)).toBeNull();
    expect(await approvalService.get(tenantB, APPROVAL_A)).toBeNull();
    const eventsB = await auditService.list(tenantB);
    expect(eventsB.map((event) => event.id)).not.toContain(eventAId);
    expect(eventsB.every((event) => event.tenant_id === tenantB)).toBe(true);
    expect(artifacts.open(tenantB, ARTIFACT_A)).toBeNull();
    expect(artifacts.read(tenantB, ARTIFACT_A)).toBeNull();
  });
});
