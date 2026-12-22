import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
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
import { createDiagnosisRepository } from "../apps/server/src/db/diagnosis-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createFailuresRepository } from "../apps/server/src/db/repositories/failures.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import {
  createFailureService,
  type FailureRepository,
} from "../apps/server/src/failures/index.js";
import type {
  HookAuthResult,
  InstanceService,
} from "../apps/server/src/instances/service.js";
import {
  createDiagnosisService,
  createJsonArtifactReader,
  type DiagnosisRepository,
} from "../apps/server/src/pipeline/diagnose.js";

/**
 * Deterministic diagnosis live contract (issue #94): migrated diagnosis
 * columns, tenant-scoped atomic persistence, conclusive diagnosing→diagnosed
 * transitions with one audit row, idempotent repeats, exact 422 evidence, and
 * inconclusive runs left in diagnosing.
 */

const baseDatabaseUrl = resolveDatabaseUrl(process.env);

const FAILURE_401 = "44444444-4444-4444-8444-444444444451";
const FAILURE_422 = "44444444-4444-4444-8444-444444444452";
const FAILURE_INCONCLUSIVE = "44444444-4444-4444-8444-444444444453";
const FAILURE_NEW = "44444444-4444-4444-8444-444444444454";
const FAILURE_OTHER = "44444444-4444-4444-8444-444444444455";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const USER_B = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const TOKEN_A = "diagnosis-live-session-a";
const TOKEN_B = "diagnosis-live-session-b";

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

describeLive("deterministic diagnosis against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_diagnosis_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let artifactsRoot = "";
  let app: ReturnType<typeof createApp>;
  let tenantA = "";
  let tenantB = "";

  async function seedFailure(input: {
    id: string;
    tenantId: string;
    workflowId: string;
    executionId: string;
    status: string;
    payload: unknown;
    errorMessage?: string | null;
    createdAt: string;
  }): Promise<void> {
    await tenantScope(applicationPool!, input.tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, workflow_id, execution_id, status, payload,
           error_message, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::timestamptz, $8::timestamptz)`,
        [
          input.id,
          input.tenantId,
          input.workflowId,
          input.executionId,
          input.status,
          JSON.stringify(input.payload),
          input.errorMessage ?? null,
          input.createdAt,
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
        [userId, tenantId, email, "Diagnosis Live"],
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
      name: "Diagnosis Tenant A",
      slug: `diagnosis-a-${suffix}`,
    });
    const createdB = await createTenant(admin, {
      name: "Diagnosis Tenant B",
      slug: `diagnosis-b-${suffix}`,
    });
    tenantA = createdA.id;
    tenantB = createdB.id;

    await createTenantSession(tenantA, USER_A, `diagnosis-a-${suffix}@example.test`, TOKEN_A);
    await createTenantSession(tenantB, USER_B, `diagnosis-b-${suffix}@example.test`, TOKEN_B);

    await seedFailure({
      id: FAILURE_401,
      tenantId: tenantA,
      workflowId: "wf-401",
      executionId: "exec-401",
      status: "diagnosing",
      payload: { node: "Map", statusCode: 401, body: { error: "Unauthorized" } },
      createdAt: "2026-01-02T10:00:00.000Z",
    });
    await seedFailure({
      id: FAILURE_422,
      tenantId: tenantA,
      workflowId: "wf-422",
      executionId: "exec-422",
      status: "diagnosing",
      payload: {
        node: "Map",
        statusCode: 422,
        body: { error: "Unprocessable Entity", detail: "field mapping mismatch" },
      },
      createdAt: "2026-01-02T10:01:00.000Z",
    });
    await seedFailure({
      id: FAILURE_INCONCLUSIVE,
      tenantId: tenantA,
      workflowId: "wf-inconclusive",
      executionId: "exec-inconclusive",
      status: "diagnosing",
      payload: { error: "fetch failed" },
      errorMessage: "fetch failed",
      createdAt: "2026-01-02T10:02:00.000Z",
    });
    await seedFailure({
      id: FAILURE_NEW,
      tenantId: tenantA,
      workflowId: "wf-new",
      executionId: "exec-new",
      status: "new",
      payload: { node: "Map", statusCode: 401 },
      createdAt: "2026-01-02T10:03:00.000Z",
    });
    await seedFailure({
      id: FAILURE_OTHER,
      tenantId: tenantB,
      workflowId: "wf-other",
      executionId: "exec-other",
      status: "diagnosing",
      payload: { node: "Map", statusCode: 401 },
      createdAt: "2026-01-02T10:04:00.000Z",
    });

    artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-diagnosis-live-"));
    const artifacts = new ArtifactStore({ root: artifactsRoot });
    const failures = createFailureService({
      repository: createFailuresRepository(applicationPool),
    });
    const diagnosis = createDiagnosisService({
      repository: createDiagnosisRepository(applicationPool),
      artifactReader: createJsonArtifactReader(artifacts),
    });
    app = createApp({
      auth: createAuthService({
        repository: createAuthRepository(applicationPool),
      }),
      artifacts,
      instances: instancesStub,
      capture: captureStub,
      failures,
      diagnosis,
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

  async function diagnosisRows(failureId: string): Promise<Array<Record<string, unknown>>> {
    return tenantScope(applicationPool!, tenantA).run(async (client) => {
      const result = await client.query(
        `SELECT failure_class, summary, root_cause, confidence, rule_hits,
                evidence, affected_nodes, recommended_fix
         FROM diagnoses
         WHERE failure_id = $1
         ORDER BY created_at ASC, id ASC`,
        [failureId],
      );
      return result.rows;
    });
  }

  async function auditCount(failureId: string, stage: string): Promise<number> {
    const result = await adminPool!.query(
      `SELECT count(*)::int AS count
       FROM audit_events
       WHERE action = 'status_transition'
         AND payload->>'failure_id' = $1
         AND payload->>'stage' = $2`,
      [failureId, stage],
    );
    return Number(result.rows[0]?.count ?? -1);
  }

  it("persists a conclusive 401 diagnosis, transitions to diagnosed, and is idempotent", async () => {
    const unauthorized = await app.request(`/api/failures/${FAILURE_401}/diagnose`, {
      method: "POST",
    });
    expect(unauthorized.status).toBe(401);

    const crossTenant = await app.request(`/api/failures/${FAILURE_401}/diagnose`, {
      method: "POST",
      headers: headersB(),
    });
    expect(crossTenant.status).toBe(404);
    expect(await crossTenant.json()).toEqual({ error: "not_found" });

    const malformed = await app.request("/api/failures/not-a-uuid/diagnose", {
      method: "POST",
      headers: headersA(),
    });
    expect(malformed.status).toBe(404);

    const response = await app.request(`/api/failures/${FAILURE_401}/diagnose`, {
      method: "POST",
      headers: headersA(),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      id: FAILURE_401,
      tenant_id: tenantA,
      status: "diagnosed",
      diagnosis: {
        failure_class: "credential_or_permission",
        root_cause: expect.stringContaining("401"),
        confidence: expect.any(Number),
        rule_hits: expect.arrayContaining(["http_401"]),
        evidence: expect.any(Array),
        evidence_pointers: expect.any(Array),
        affected_nodes: ["Map"],
        recommended_fix: expect.stringMatching(/credential|token|API key/i),
      },
    });
    const diagnosis = body.diagnosis as Record<string, unknown>;
    expect(diagnosis.affected_nodes).toEqual(["Map"]);
    expect(diagnosis.recommended_fix).toEqual(expect.stringMatching(/credential|token|API key/i));
    expect(diagnosis.root_cause).toBe(diagnosis.summary);
    expect(diagnosis.evidence).toEqual(diagnosis.evidence_pointers);
    const evidence = diagnosis.evidence as Array<Record<string, unknown>>;
    expect(evidence.length).toBeGreaterThan(0);
    expect(evidence[0]).toMatchObject({
      kind: expect.any(String),
      node: "Map",
      path: expect.any(String),
      quote: expect.stringContaining("401"),
    });

    const readBack = await app.request(`/api/failures/${FAILURE_401}`, {
      headers: headersA(),
    });
    expect(readBack.status).toBe(200);
    expect(await readBack.json()).toMatchObject({
      id: FAILURE_401,
      status: "diagnosed",
      diagnosis: {
        failure_class: "credential_or_permission",
        root_cause: expect.stringContaining("401"),
        affected_nodes: ["Map"],
        recommended_fix: expect.stringMatching(/credential|token|API key/i),
      },
    });

    const rows = await diagnosisRows(FAILURE_401);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      failure_class: "credential_or_permission",
      root_cause: expect.stringContaining("401"),
      summary: expect.stringContaining("401"),
      confidence: expect.any(Number),
      affected_nodes: ["Map"],
      recommended_fix: expect.stringMatching(/credential|token|API key/i),
    });
    expect(rows[0]?.rule_hits).toContain("http_401");
    expect(Array.isArray(rows[0]?.evidence)).toBe(true);
    expect(await auditCount(FAILURE_401, "diagnosis")).toBe(1);

    const audit = await adminPool!.query(
      `SELECT actor, payload
       FROM audit_events
       WHERE action = 'status_transition'
         AND payload->>'failure_id' = $1
         AND payload->>'stage' = 'diagnosis'`,
      [FAILURE_401],
    );
    expect(audit.rows[0]).toMatchObject({
      actor: "diagnosis",
      payload: expect.objectContaining({
        failure_id: FAILURE_401,
        from: "diagnosing",
        to: "diagnosed",
        stage: "diagnosis",
        failure_class: "credential_or_permission",
        rule_hits: expect.arrayContaining(["http_401"]),
      }),
    });

    const second = await app.request(`/api/failures/${FAILURE_401}/diagnose`, {
      method: "POST",
      headers: headersA(),
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ ok: true, id: FAILURE_401, status: "diagnosed" });
    expect(await diagnosisRows(FAILURE_401)).toHaveLength(1);
    expect(await auditCount(FAILURE_401, "diagnosis")).toBe(1);
  });

  it("persists 422 evidence with node_output pointer, node Map, and 422 quote", async () => {
    const response = await app.request(`/api/failures/${FAILURE_422}/diagnose`, {
      method: "POST",
      headers: headersA(),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      id: FAILURE_422,
      status: "diagnosed",
      diagnosis: {
        failure_class: "field_mapping_or_schema",
        rule_hits: expect.arrayContaining(["http_422"]),
        affected_nodes: ["Map"],
        recommended_fix: expect.stringMatching(/payload|field|schema/i),
      },
    });
    const diagnosis = body.diagnosis as Record<string, unknown>;
    const evidence = diagnosis.evidence as Array<Record<string, unknown>>;
    const pointer = evidence.find(
      (entry) => entry.kind === "node_output" && entry.node === "Map",
    );
    expect(pointer).toBeDefined();
    expect(Object.keys(pointer!).sort()).toEqual(["kind", "node", "path", "quote"]);
    expect(String(pointer!.path).length).toBeGreaterThan(0);
    expect(String(pointer!.quote)).toContain("422");
    expect(String(pointer!.quote)).toContain("field mapping mismatch");
    expect(await auditCount(FAILURE_422, "diagnosis")).toBe(1);

    const rows = await diagnosisRows(FAILURE_422);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.rule_hits).toContain("http_422");
    expect(Array.isArray(rows[0]?.evidence)).toBe(true);
    expect(rows[0]).toMatchObject({
      affected_nodes: ["Map"],
      recommended_fix: expect.stringMatching(/payload|field|schema/i),
    });
  });

  it("keeps inconclusive failures in diagnosing and writes no transition audit", async () => {
    const response = await app.request(
      `/api/failures/${FAILURE_INCONCLUSIVE}/diagnose`,
      { method: "POST", headers: headersA() },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      id: FAILURE_INCONCLUSIVE,
      status: "diagnosing",
      diagnosis: {
        failure_class: null,
        root_cause: null,
        confidence: 0,
        rule_hits: [],
        affected_nodes: [],
        recommended_fix: null,
      },
    });
    const state = await tenantScope(applicationPool!, tenantA).run(async (client) => {
      const result = await client.query(
        "SELECT status FROM failures WHERE id = $1",
        [FAILURE_INCONCLUSIVE],
      );
      return String(result.rows[0]?.status ?? "");
    });
    expect(state).toBe("diagnosing");
    const rows = await diagnosisRows(FAILURE_INCONCLUSIVE);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      failure_class: null,
      confidence: 0,
      affected_nodes: [],
      recommended_fix: null,
    });
    expect(rows[0]?.rule_hits).toEqual([]);
    expect(await auditCount(FAILURE_INCONCLUSIVE, "diagnosis")).toBe(0);
  });

  it("rejects non-diagnosing failures with 409 and leaves no diagnosis or audit", async () => {
    const response = await app.request(`/api/failures/${FAILURE_NEW}/diagnose`, {
      method: "POST",
      headers: headersA(),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "invalid_transition",
      from: "new",
      to: "diagnosed",
    });
    expect(await diagnosisRows(FAILURE_NEW)).toHaveLength(0);
    expect(await auditCount(FAILURE_NEW, "diagnosis")).toBe(0);

    const crossTenant = await app.request(`/api/failures/${FAILURE_OTHER}/diagnose`, {
      method: "POST",
      headers: headersA(),
    });
    expect(crossTenant.status).toBe(404);
    expect(await diagnosisRows(FAILURE_OTHER)).toHaveLength(0);
  });

  it("exposes a diagnosis repository port compatible with the live adapter", async () => {
    const repository: DiagnosisRepository = createDiagnosisRepository(applicationPool!);
    const context = await repository.findFailure(tenantA, FAILURE_422);
    expect(context).toMatchObject({
      id: FAILURE_422,
      status: "diagnosed",
    });
    expect(await repository.findFailure(tenantA, FAILURE_OTHER)).toBeNull();
    expect(await repository.findFailure(tenantA, "not-a-uuid")).toBeNull();
    const failureRepo: FailureRepository = createFailuresRepository(applicationPool!);
    const detail = await failureRepo.findDetail(tenantA, FAILURE_422);
    expect(detail?.diagnosis?.ruleHits).toContain("http_422");
    expect(detail?.diagnosis?.affectedNodes).toEqual(["Map"]);
    expect(detail?.diagnosis?.recommendedFix).toEqual(
      expect.stringMatching(/payload|field|schema/i),
    );
    expect(detail?.diagnosis?.evidence?.[0]).toMatchObject({
      kind: expect.any(String),
      quote: expect.any(String),
    });
  });
});
