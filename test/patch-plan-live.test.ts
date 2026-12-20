import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import { createAuthService } from "../apps/server/src/auth/service.js";
import { hashSessionToken } from "../apps/server/src/auth/session.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { createAuthRepository } from "../apps/server/src/db/auth-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createPatchPlanRepository } from "../apps/server/src/db/patch-plan-repository.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createFailuresRepository } from "../apps/server/src/db/repositories/failures.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import { createFailureService } from "../apps/server/src/failures/index.js";
import type {
  HookAuthResult,
  InstanceService,
} from "../apps/server/src/instances/service.js";
import { createJsonArtifactReader } from "../apps/server/src/pipeline/diagnose.js";
import { createPatchPlanService } from "../apps/server/src/pipeline/patch-plan.js";

/**
 * Patch planning live contract (issue #96): migration 0011 columns, locked
 * patch persistence with state-machine audit rows, explicit refusals with no
 * patch row, rejected plans writing nothing, idempotent repeats, and RLS
 * tenant isolation for patch rows/context.
 */

const migrationSql = readFileSync(
  "apps/server/migrations/0011_patch_planning.sql",
  "utf8",
);

describe("patch planning migration contract", () => {
  it("adds nullable risk_level on patches and patch_refusal_reason on failures", () => {
    expect(migrationSql).toMatch(/ALTER TABLE patches ADD COLUMN IF NOT EXISTS risk_level text/i);
    expect(migrationSql).toMatch(
      /ALTER TABLE failures ADD COLUMN IF NOT EXISTS patch_refusal_reason text/i,
    );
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

const FAILURE_422 = "44444444-4444-4444-8444-444444444471";
const FAILURE_WEBHOOK = "44444444-4444-4444-8444-444444444472";
const FAILURE_CREDENTIAL = "44444444-4444-4444-8444-444444444473";
const FAILURE_REJECT = "44444444-4444-4444-8444-444444444474";
const FAILURE_INVALID_STATUS = "44444444-4444-4444-8444-444444444475";
const FAILURE_TENANT_B = "44444444-4444-4444-8444-444444444476";
const FAILURE_MISSING_WORKFLOW = "44444444-4444-4444-8444-444444444477";
const FAILURE_REWIRING = "44444444-4444-4444-8444-444444444478";
const FAILURE_HTTP_401 = "44444444-4444-4444-8444-444444444479";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa71";
const USER_B = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa72";
const TOKEN_A = "patch-live-session-a";
const TOKEN_B = "patch-live-session-b";

const workflowFixture = () => ({
  name: "Patch Live Workflow",
  nodes: [
    {
      name: "Webhook",
      type: "n8n-nodes-base.webhook",
      parameters: { path: "hook" },
    },
    {
      name: "Map",
      type: "n8n-nodes-base.set",
      parameters: { values: { string: [{ name: "user", value: "={{ $json.old }}" }] } },
    },
    {
      name: "Call API",
      type: "n8n-nodes-base.httpRequest",
      parameters: { method: "GET", url: "https://example.test" },
    },
  ],
  connections: {},
});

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

describeLive("patch planning against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_patch_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let artifactsRoot = "";
  let artifacts: ArtifactStore;
  let app: ReturnType<typeof createApp>;
  let tenantA = "";
  let tenantB = "";
  let workflowKey = "";

  async function seedFailure(input: {
    id: string;
    tenantId: string;
    status: string;
    payload: unknown;
    workflowObjectKey?: string | null;
  }): Promise<void> {
    await tenantScope(applicationPool!, input.tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, workflow_id, execution_id, status, payload,
           error_message, workflow_object_key, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::timestamptz, $9::timestamptz)`,
        [
          input.id,
          input.tenantId,
          `wf-${input.id.slice(-4)}`,
          `exec-${input.id.slice(-4)}`,
          input.status,
          JSON.stringify(input.payload),
          "patch planning live fixture",
          input.workflowObjectKey ?? null,
          "2026-03-01T10:00:00.000Z",
        ],
      );
    });
  }

  async function seedDiagnosis(input: {
    tenantId: string;
    failureId: string;
    failureClass: string;
    rootCause: string;
    affectedNodes: string[];
  }): Promise<void> {
    await tenantScope(applicationPool!, input.tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO diagnoses (
           tenant_id, failure_id, failure_class, summary, root_cause,
           confidence, rule_hits, evidence, affected_nodes, created_at
         ) VALUES ($1, $2, $3, $4, $5, 0.9, $6::jsonb, $7::jsonb, $8::jsonb, $9::timestamptz)`,
        [
          input.tenantId,
          input.failureId,
          input.failureClass,
          input.rootCause,
          input.rootCause,
          JSON.stringify([]),
          JSON.stringify([
            {
              kind: "node_output",
              node: input.affectedNodes[0] ?? null,
              path: "fixture",
              quote: input.rootCause,
            },
          ]),
          JSON.stringify(input.affectedNodes),
          "2026-03-01T11:00:00.000Z",
        ],
      );
    });
  }

  async function createTenantSession(
    tenantId: string,
    userId: string,
    email: string,
    token: string,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO users (id, tenant_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, 'owner', NULL)`,
        [userId, tenantId, email, "Patch Live"],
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
      name: "Patch Tenant A",
      slug: `patch-a-${suffix}`,
    });
    const createdB = await createTenant(admin, {
      name: "Patch Tenant B",
      slug: `patch-b-${suffix}`,
    });
    tenantA = createdA.id;
    tenantB = createdB.id;

    await createTenantSession(tenantA, USER_A, `patch-a-${suffix}@example.test`, TOKEN_A);
    await createTenantSession(tenantB, USER_B, `patch-b-${suffix}@example.test`, TOKEN_B);

    artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-patch-live-"));
    artifacts = new ArtifactStore({ root: artifactsRoot });
    const stored = artifacts.store(tenantA, workflowFixture(), {
      id: `workflow-${suffix}`,
      contentType: "application/json",
    });
    workflowKey = stored.key;

    await seedFailure({
      id: FAILURE_422,
      tenantId: tenantA,
      status: "diagnosed",
      payload: { node: "Map", statusCode: 422, body: { detail: "field mapping mismatch" } },
      workflowObjectKey: workflowKey,
    });
    await seedDiagnosis({
      tenantId: tenantA,
      failureId: FAILURE_422,
      failureClass: "field_mapping_or_schema",
      rootCause: "HTTP 422 field mapping mismatch",
      affectedNodes: ["Map"],
    });

    await seedFailure({
      id: FAILURE_WEBHOOK,
      tenantId: tenantA,
      status: "diagnosed",
      payload: { node: "Webhook", statusCode: 422 },
      workflowObjectKey: workflowKey,
    });
    await seedDiagnosis({
      tenantId: tenantA,
      failureId: FAILURE_WEBHOOK,
      failureClass: "field_mapping_or_schema",
      rootCause: "HTTP 422 on webhook payload",
      affectedNodes: ["Webhook"],
    });

    await seedFailure({
      id: FAILURE_CREDENTIAL,
      tenantId: tenantA,
      status: "diagnosed",
      payload: { node: "Map", statusCode: 401 },
      workflowObjectKey: workflowKey,
    });
    await seedDiagnosis({
      tenantId: tenantA,
      failureId: FAILURE_CREDENTIAL,
      failureClass: "credential_or_permission",
      rootCause: "HTTP 401 Unauthorized: credential rejected",
      affectedNodes: ["Map"],
    });

    await seedFailure({
      id: FAILURE_REJECT,
      tenantId: tenantA,
      status: "diagnosed",
      payload: { node: "Map", statusCode: 422 },
      workflowObjectKey: workflowKey,
    });
    await seedDiagnosis({
      tenantId: tenantA,
      failureId: FAILURE_REJECT,
      failureClass: "field_mapping_or_schema",
      rootCause: "HTTP 422 field mapping mismatch",
      affectedNodes: ["Map"],
    });

    await seedFailure({
      id: FAILURE_INVALID_STATUS,
      tenantId: tenantA,
      status: "diagnosing",
      payload: { node: "Map", statusCode: 422 },
      workflowObjectKey: workflowKey,
    });

    await seedFailure({
      id: FAILURE_TENANT_B,
      tenantId: tenantB,
      status: "diagnosed",
      payload: { node: "Map", statusCode: 422 },
      workflowObjectKey: null,
    });

    await seedFailure({
      id: FAILURE_MISSING_WORKFLOW,
      tenantId: tenantA,
      status: "diagnosed",
      payload: { node: "Webhook", statusCode: 422 },
      workflowObjectKey: null,
    });
    await seedDiagnosis({
      tenantId: tenantA,
      failureId: FAILURE_MISSING_WORKFLOW,
      failureClass: "field_mapping_or_schema",
      rootCause: "HTTP 422 on webhook payload",
      affectedNodes: ["Webhook"],
    });

    await seedFailure({
      id: FAILURE_REWIRING,
      tenantId: tenantA,
      status: "diagnosed",
      payload: { node: "Map", statusCode: 422 },
      workflowObjectKey: workflowKey,
    });
    await seedDiagnosis({
      tenantId: tenantA,
      failureId: FAILURE_REWIRING,
      failureClass: "workflow_rewiring",
      rootCause: "Workflow-wide rewiring required",
      affectedNodes: ["Map"],
    });

    await seedFailure({
      id: FAILURE_HTTP_401,
      tenantId: tenantA,
      status: "diagnosed",
      payload: { node: "Map" },
      workflowObjectKey: workflowKey,
    });
    await seedDiagnosis({
      tenantId: tenantA,
      failureId: FAILURE_HTTP_401,
      failureClass: "http_401",
      rootCause: "Request failed with status code 401",
      affectedNodes: ["Map"],
    });

    app = createApp({
      auth: createAuthService({
        repository: createAuthRepository(applicationPool),
      }),
      artifacts,
      instances: instancesStub,
      capture: captureStub,
      failures: createFailureService({
        repository: createFailuresRepository(applicationPool),
      }),
      patchPlanning: createPatchPlanService({
        repository: createPatchPlanRepository(applicationPool),
        artifactReader: createJsonArtifactReader(artifacts),
      }),
    });
  }, 60_000);

  afterAll(async () => {
    if (applicationPool !== undefined) await applicationPool.end().catch(() => undefined);
    if (adminPool !== undefined) await adminPool.end().catch(() => undefined);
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

  const headersA = () => ({ cookie: `kintsugi_session=${TOKEN_A}` });
  const headersB = () => ({ cookie: `kintsugi_session=${TOKEN_B}` });

  async function patchRows(failureId: string): Promise<Array<Record<string, unknown>>> {
    const result = await adminPool!.query(
      `SELECT id, status, risk_level, patch FROM patches WHERE failure_id = $1 ORDER BY created_at, id`,
      [failureId],
    );
    return result.rows;
  }

  async function failureState(failureId: string): Promise<{
    status: string;
    patchRefusalReason: string | null;
  }> {
    const result = await adminPool!.query(
      `SELECT status, patch_refusal_reason FROM failures WHERE id = $1`,
      [failureId],
    );
    return {
      status: String(result.rows[0]?.status ?? ""),
      patchRefusalReason:
        result.rows[0]?.patch_refusal_reason === null ||
        result.rows[0]?.patch_refusal_reason === undefined
          ? null
          : String(result.rows[0]?.patch_refusal_reason),
    };
  }

  async function auditRows(
    failureId: string,
    action?: string,
  ): Promise<Array<Record<string, unknown>>> {
    const result = await adminPool!.query(
      `SELECT action, actor, payload FROM audit_events
       WHERE payload->>'failure_id' = $1
         ${action === undefined ? "" : "AND action = $2"}
       ORDER BY created_at ASC, id ASC`,
      action === undefined ? [failureId] : [failureId, action],
    );
    return result.rows;
  }

  it("writes one risk-labelled patch row for the 422 mapping failure, audits both patch transitions, and is idempotent", async () => {
    const unauthorized = await app.request(`/api/failures/${FAILURE_422}/patch`, {
      method: "POST",
    });
    expect(unauthorized.status).toBe(401);

    const crossTenant = await app.request(`/api/failures/${FAILURE_422}/patch`, {
      method: "POST",
      headers: headersB(),
    });
    expect(crossTenant.status).toBe(404);

    const response = await app.request(`/api/failures/${FAILURE_422}/patch`, {
      method: "POST",
      headers: headersA(),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      id: FAILURE_422,
      status: "patch_ready",
      failure_status: "patched",
      valid: true,
      risk_level: expect.stringMatching(/^(low|medium)$/),
      refusal_reason: null,
    });
    const diff = body.diff as {
      added: unknown[];
      removed: unknown[];
      changed: Array<{ name: string; leafPath: string }>;
    };
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.changed.length).toBeGreaterThan(0);
    expect(diff.changed.every((entry) => entry.name === "Map")).toBe(true);
    expect(diff.changed.every((entry) => entry.leafPath.startsWith("nodes.Map."))).toBe(true);

    const rows = await patchRows(FAILURE_422);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "patch_ready",
      risk_level: body.risk_level,
    });
    expect(await failureState(FAILURE_422)).toEqual({
      status: "patched",
      patchRefusalReason: null,
    });
    const audits = await auditRows(FAILURE_422, "status_transition");
    expect(audits).toHaveLength(2);
    expect(audits.map((row) => (row.payload as Record<string, unknown>).from)).toEqual([
      "diagnosed",
      "patching",
    ]);
    expect(audits.map((row) => (row.payload as Record<string, unknown>).to)).toEqual([
      "patching",
      "patched",
    ]);
    expect(audits.every((row) => row.actor === "patch")).toBe(true);

    const detail = await app.request(`/api/failures/${FAILURE_422}`, {
      headers: headersA(),
    });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody).toMatchObject({
      status: "patched",
      patch_refusal_reason: null,
    });
    expect(detailBody.patches).toEqual([
      expect.objectContaining({
        status: "patch_ready",
        risk_level: body.risk_level,
      }),
    ]);

    const repeat = await app.request(`/api/failures/${FAILURE_422}/patch`, {
      method: "POST",
      headers: headersA(),
    });
    expect(repeat.status).toBe(200);
    const repeatBody = (await repeat.json()) as Record<string, unknown>;
    expect(repeatBody).toMatchObject({
      status: "patch_ready",
      failure_status: "patched",
      already_patched: true,
    });
    expect(repeatBody.patch).toMatchObject((body.patch as Record<string, unknown>));
    expect(await patchRows(FAILURE_422)).toHaveLength(1);
    expect(await auditRows(FAILURE_422, "status_transition")).toHaveLength(2);
  });

  it("refuses webhook triggers with trigger_node and credential diagnoses with credentials, writing no patch row", async () => {
    const webhook = await app.request(`/api/failures/${FAILURE_WEBHOOK}/patch`, {
      method: "POST",
      headers: headersA(),
    });
    expect(webhook.status).toBe(200);
    const webhookBody = (await webhook.json()) as Record<string, unknown>;
    expect(webhookBody).toMatchObject({
      ok: true,
      status: "refused",
      failure_status: "diagnosed",
      reason: "trigger_node",
      refusal_reason: "trigger_node",
      risk_level: "high",
      patch: null,
      patches: [],
    });
    expect(await patchRows(FAILURE_WEBHOOK)).toHaveLength(0);
    expect(await failureState(FAILURE_WEBHOOK)).toEqual({
      status: "diagnosed",
      patchRefusalReason: "trigger_node",
    });
    const webhookAudits = await auditRows(FAILURE_WEBHOOK, "patch_refused");
    expect(webhookAudits).toHaveLength(1);
    expect(webhookAudits[0]).toMatchObject({
      actor: "patch",
      payload: expect.objectContaining({
        failure_id: FAILURE_WEBHOOK,
        reason: "trigger_node",
      }),
    });

    const credential = await app.request(`/api/failures/${FAILURE_CREDENTIAL}/patch`, {
      method: "POST",
      headers: headersA(),
    });
    expect(credential.status).toBe(200);
    const credentialBody = (await credential.json()) as Record<string, unknown>;
    expect(credentialBody).toMatchObject({
      ok: true,
      status: "refused",
      failure_status: "diagnosed",
      reason: "credentials",
      refusal_reason: "credentials",
      risk_level: "high",
      patch: null,
    });
    expect(credentialBody.status).not.toBe("patch_ready");
    expect(await patchRows(FAILURE_CREDENTIAL)).toHaveLength(0);
    expect(await failureState(FAILURE_CREDENTIAL)).toEqual({
      status: "diagnosed",
      patchRefusalReason: "credentials",
    });
    expect(await auditRows(FAILURE_CREDENTIAL, "patch_refused")).toHaveLength(1);

    const detail = await app.request(`/api/failures/${FAILURE_CREDENTIAL}`, {
      headers: headersA(),
    });
    expect(await detail.json()).toMatchObject({
      status: "diagnosed",
      patch_refusal_reason: "credentials",
      refusal_reason: "credentials",
      patches: [],
    });
  });

  it("refuses missing-workflow triggers, diagnosis-driven rewiring, and http 401 wording", async () => {
    const cases = [
      { failureId: FAILURE_MISSING_WORKFLOW, reason: "trigger_node" },
      { failureId: FAILURE_REWIRING, reason: "workflow_rewiring" },
      { failureId: FAILURE_HTTP_401, reason: "credentials" },
    ];
    for (const { failureId, reason } of cases) {
      const response = await app.request(`/api/failures/${failureId}/patch`, {
        method: "POST",
        headers: headersA(),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        ok: true,
        status: "refused",
        failure_status: "diagnosed",
        reason,
        refusal_reason: reason,
        risk_level: "high",
        patch: null,
        patches: [],
      });
      expect(await patchRows(failureId)).toHaveLength(0);
      expect(await failureState(failureId)).toEqual({
        status: "diagnosed",
        patchRefusalReason: reason,
      });
      expect(await auditRows(failureId, "patch_refused")).toHaveLength(1);
    }
  });

  it("rejects an unresolved op path without storing a patch row, refusal, or audit", async () => {
    const response = await app.request(`/api/failures/${FAILURE_REJECT}/patch`, {
      method: "POST",
      headers: { ...headersA(), "content-type": "application/json" },
      body: JSON.stringify({
        ops: [{ op: "set_parameter", path: "nodes.Map.parameters.missing", value: 1 }],
      }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      status: "rejected",
      failure_status: "diagnosed",
      valid: false,
      reason: "unknown_path",
      refusal_reason: null,
      risk_level: null,
      patch: null,
      patches: [],
    });
    expect((body.result as Record<string, unknown>).valid).toBe(false);
    expect(await patchRows(FAILURE_REJECT)).toHaveLength(0);
    expect(await failureState(FAILURE_REJECT)).toEqual({
      status: "diagnosed",
      patchRefusalReason: null,
    });
    expect(await auditRows(FAILURE_REJECT)).toHaveLength(0);
  });

  it("returns 409 for non-plannable failure status and isolates patch rows per tenant", async () => {
    const conflict = await app.request(
      `/api/failures/${FAILURE_INVALID_STATUS}/patch`,
      { method: "POST", headers: headersA() },
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({
      error: "invalid_transition",
      from: "diagnosing",
      to: "patched",
    });

    const tenantBView = await app.request(`/api/failures/${FAILURE_422}`, {
      headers: headersB(),
    });
    expect(tenantBView.status).toBe(404);

    const scopedRowsInTenantB = await tenantScope(applicationPool!, tenantB).run(
      async (client) => {
        const result = await client.query(
          `SELECT id FROM patches WHERE failure_id = $1`,
          [FAILURE_422],
        );
        return result.rows;
      },
    );
    expect(scopedRowsInTenantB).toEqual([]);

    const repositoryB = createPatchPlanRepository(applicationPool!);
    expect(await repositoryB.findContext(tenantB, FAILURE_422)).toBeNull();
  });
});
