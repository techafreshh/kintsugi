import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { createAuditService } from "../apps/server/src/audit/index.js";
import { createApprovalRepository } from "../apps/server/src/db/approval-repository.js";
import { createAuditRepository } from "../apps/server/src/db/audit-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createVerifyProdRepository } from "../apps/server/src/db/verify-prod-repository.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";

/**
 * Approval/publish/verify live contract (issue #101): migration 0013 columns,
 * tenant-scoped snapshot/audit ordering, published/rolled-back/verified
 * persistence with MTTR, and RLS isolation across tenants.
 */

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

const FAILURE_A = "44444444-4444-4444-8444-444444444481";
const FAILURE_B = "44444444-4444-4444-8444-444444444482";
const PATCH_A = "99999999-9999-4999-8999-999999999981";
const PATCH_B = "99999999-9999-4999-8999-999999999982";
const DIAGNOSIS_A = "77777777-7777-4777-8777-777777777781";
const DIAGNOSIS_B = "77777777-7777-4777-8777-777777777782";
const REPLAY_A = "88888888-8888-4888-8888-888888888881";
const REPLAY_ASSERTION = {
  name: "failing_node_succeeds",
  type: "failing_node_succeeds",
  passed: true,
  message: "HTTP Request recovered",
};
const NOW = "2026-03-05T10:00:00.000Z";
const PUBLISHED_AT = "2026-03-05T10:05:00.000Z";
const VERIFIED_AT = "2026-03-05T10:12:00.000Z";

describeLive("approval/publish/verify against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_approvals_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let tenantA = "";
  let tenantB = "";

  async function seedFailure(
    tenantId: string,
    failureId: string,
    status: string,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, workflow_id, execution_id, status, payload,
           error_message, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7,
                   '2026-03-05T09:00:00.000Z'::timestamptz,
                   '2026-03-05T09:00:00.000Z'::timestamptz)`,
        [
          failureId,
          tenantId,
          `wf-${failureId.slice(-4)}`,
          `exec-original-${failureId.slice(-4)}`,
          status,
          JSON.stringify({ node: "Set" }),
          "approval live fixture",
        ],
      );
    });
  }

  async function seedDiagnosis(
    tenantId: string,
    failureId: string,
    diagnosisId: string,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO diagnoses (
           id, tenant_id, failure_id, failure_class, summary, root_cause,
           confidence, rule_hits, evidence, model, mode, affected_nodes,
           recommended_fix, complex
         ) VALUES ($1, $2, $3, 'rate_limit', 'HTTP 429', 'Upstream rate limited',
                   0.9, $4::jsonb, $5::jsonb, 'rules', 'rules', $6::jsonb,
                   'Retry with backoff', false)`,
        [
          diagnosisId,
          tenantId,
          failureId,
          JSON.stringify(["http_429"]),
          JSON.stringify([
            {
              kind: "node_error",
              node: "HTTP Request",
              path: "nodes.HTTP Request.retryOnFail",
              quote: "HTTP 429 Too Many Requests",
            },
          ]),
          JSON.stringify(["HTTP Request"]),
        ],
      );
    });
  }

  async function seedPatch(
    tenantId: string,
    patchId: string,
    failureId: string,
    status: string,
    diagnosisId: string | null = null,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO patches (
           id, tenant_id, failure_id, diagnosis_id, status, risk_level, patch,
           created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, 'low', $6::jsonb,
                   '2026-03-05T09:10:00.000Z'::timestamptz,
                   '2026-03-05T09:10:00.000Z'::timestamptz)`,
        [
          patchId,
          tenantId,
          failureId,
          diagnosisId,
          status,
          JSON.stringify({
            ops: [],
            patched_workflow: { nodes: [] },
            diff: {
              changed: [
                {
                  name: "HTTP Request",
                  leafPath: "nodes.HTTP Request.retryOnFail",
                  before: false,
                  after: true,
                },
              ],
            },
          }),
        ],
      );
    });
  }

  async function auditRows(tenantId: string): Promise<Array<Record<string, unknown>>> {
    return tenantScope(applicationPool!, tenantId).run(async (client) => {
      const result = await client.query(
        `SELECT action, actor, payload FROM audit_events
         WHERE payload->>'patch_id' = $1
         ORDER BY created_at ASC, id ASC`,
        [PATCH_A],
      );
      return result.rows;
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
      name: "Approval Tenant A",
      slug: `approval-a-${suffix}`,
    });
    const createdB = await createTenant(admin, {
      name: "Approval Tenant B",
      slug: `approval-b-${suffix}`,
    });
    tenantA = createdA.id;
    tenantB = createdB.id;

    await seedFailure(tenantA, FAILURE_A, "patched");
    await seedFailure(tenantB, FAILURE_B, "patched");
    await seedDiagnosis(tenantA, FAILURE_A, DIAGNOSIS_A);
    await seedDiagnosis(tenantB, FAILURE_B, DIAGNOSIS_B);
    await seedPatch(tenantA, PATCH_A, FAILURE_A, "patch_ready", DIAGNOSIS_A);
    await seedPatch(tenantB, PATCH_B, FAILURE_B, "patch_ready", DIAGNOSIS_B);
    await tenantScope(applicationPool, tenantA).run(async (scoped) => {
      await scoped.query(
        `INSERT INTO replays (
           id, tenant_id, failure_id, patch_id, status, outcome, runner_type,
           assertions, mocked_calls, violations, duration_ms
         ) VALUES ($1, $2, $3, $4, 'passed', 'passed', 'runner',
                   $5::jsonb, 1, 0, 120)`,
        [
          REPLAY_A,
          tenantA,
          FAILURE_A,
          PATCH_A,
          JSON.stringify([REPLAY_ASSERTION]),
        ],
      );
    });
  }, 60_000);

  afterAll(async () => {
    if (applicationPool !== undefined) await applicationPool.end().catch(() => undefined);
    if (adminPool !== undefined) await adminPool.end().catch(() => undefined);
    if (baseAdminPool !== undefined) {
      await baseAdminPool
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
      await baseAdminPool.end().catch(() => undefined);
    }
  }, 30_000);

  it("adds migration 0013 snapshot/publish/verify/MTTR columns", async () => {
    const result = await adminPool!.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name IN ('patches', 'failures', 'approvals')
         AND column_name IN (
           'snapshot_artifact_key', 'snapshot_version_id',
           'published_version_id', 'published_at', 'rolled_back_at',
           'restored_version_id', 'verified_at', 'verified_execution_id',
           'mttr_ms'
         )`,
    );
    const pairs = new Set(
      result.rows.map((row) => `${String(row.table_name)}.${String(row.column_name)}`),
    );
    for (const table of ["patches", "failures", "approvals"]) {
      for (const column of [
        "snapshot_artifact_key",
        "snapshot_version_id",
        "published_version_id",
        "published_at",
        "rolled_back_at",
        "verified_at",
        "mttr_ms",
      ]) {
        expect(pairs.has(`${table}.${column}`), `${table}.${column}`).toBe(true);
      }
    }
  });

  it("persists snapshot + pre-publish audit, publish, rollback, and verification with RLS", async () => {
    const approvals = createApprovalRepository(applicationPool!);
    const verify = createVerifyProdRepository(applicationPool!);

    const initial = await approvals.findPatchContext(tenantA, PATCH_A);
    expect(initial).not.toBeNull();
    expect(initial?.latestReplay).toMatchObject({
      id: REPLAY_A,
      status: "passed",
      outcome: "passed",
      runnerType: "runner",
      mockedCalls: 1,
      violations: 0,
      durationMs: 120,
      assertions: [REPLAY_ASSERTION],
    });
    expect(initial?.diagnosis).toMatchObject({
      id: DIAGNOSIS_A,
      failureClass: "rate_limit",
      rootCause: "Upstream rate limited",
      ruleHits: ["http_429"],
      evidence: [
        {
          kind: "node_error",
          node: "HTTP Request",
          path: "nodes.HTTP Request.retryOnFail",
          quote: "HTTP 429 Too Many Requests",
        },
      ],
    });
    expect(initial?.status).toBe("patch_ready");
    const initialVerify = await verify.findContext(tenantA, PATCH_A);
    expect(initialVerify).toMatchObject({
      id: PATCH_A,
      failureId: FAILURE_A,
      status: "patch_ready",
      failureStatus: "patched",
    });
    const initialByFailure = await verify.findLatestForFailure(
      tenantA,
      FAILURE_A,
    );
    expect(initialByFailure).toMatchObject({
      id: PATCH_A,
      failureId: FAILURE_A,
      status: "patch_ready",
    });
    const queueA = await approvals.listQueue(tenantA);
    expect(queueA[0]?.diagnosis?.failureClass).toBe("rate_limit");
    expect(queueA[0]?.latestReplay?.assertions).toEqual([REPLAY_ASSERTION]);
    expect(queueA[0]?.latestReplay?.mockedCalls).toBe(1);

    const crossTenant = await approvals.findPatchContext(tenantB, PATCH_A);
    expect(crossTenant).toBeNull();
    expect(await approvals.findPatchContext(tenantA, PATCH_B)).toBeNull();
    expect(await approvals.findByApprovalId(tenantB, PATCH_A)).toBeNull();
    expect((await approvals.listQueue(tenantB)).map((entry) => entry.id)).toEqual([
      PATCH_B,
    ]);

    const snapshotKey = `tenant/${tenantA}/snapshot-${PATCH_A}`;
    const recorded = await approvals.recordSnapshot({
      tenantId: tenantA,
      patchId: PATCH_A,
      failureId: FAILURE_A,
      snapshotArtifactKey: snapshotKey,
      snapshotVersionId: "v1",
      workflowId: "wf-0041",
      instanceId: null,
      actor: "owner-1",
    });
    expect(recorded.status).toBe("ok");
    if (recorded.status !== "ok") return;
    expect(recorded.context.status).toBe("patch_ready");
    expect(recorded.context.snapshotArtifactKey).toBe(snapshotKey);
    expect(recorded.context.snapshotVersionId).toBe("v1");
    expect(recorded.context.approvalId).not.toBeNull();
    expect(recorded.context.approvalStatus).toBe("pending");
    expect(verify.findContextByApprovalId).toBeDefined();
    if (verify.findContextByApprovalId === undefined) return;
    if (recorded.context.approvalId === null) return;
    const initialByApproval = await verify.findContextByApprovalId(
      tenantA,
      recorded.context.approvalId,
    );
    expect(initialByApproval).toMatchObject({
      id: PATCH_A,
      failureId: FAILURE_A,
      status: "patch_ready",
      failureStatus: "patched",
    });
    const approvalAfterSnapshot = await tenantScope(applicationPool!, tenantA).run(
      async (client) => {
        const result = await client.query(
          `SELECT snapshot_artifact_key, snapshot_version_id, published_version_id
           FROM approvals WHERE patch_id = $1`,
          [PATCH_A],
        );
        return result.rows[0];
      },
    );
    expect(approvalAfterSnapshot).toMatchObject({
      snapshot_artifact_key: snapshotKey,
      snapshot_version_id: "v1",
      published_version_id: null,
    });

    const prePublishAudit = await auditRows(tenantA);
    expect(prePublishAudit.map((row) => row.action)).toEqual(["approve"]);
    expect(prePublishAudit[0]?.payload).toMatchObject({
      failure_id: FAILURE_A,
      patch_id: PATCH_A,
      action: "approve",
      stage: "approval",
      snapshot_artifact_key: snapshotKey,
      snapshot_version_id: "v1",
    });

    const published = await approvals.markPublished({
      tenantId: tenantA,
      patchId: PATCH_A,
      actor: "owner-1",
      publishedVersionId: "v2",
      publishedAt: PUBLISHED_AT,
      publicationStatus: "published",
      snapshotVersionId: "v1",
    });
    expect(published.status).toBe("ok");
    if (published.status !== "ok") return;
    expect(published.context.status).toBe("published");
    expect(published.context.failureStatus).toBe("published");
    expect(published.context.publishedVersionId).toBe("v2");
    expect(published.context.publishedAt).toBe(PUBLISHED_AT);
    expect(published.context.approvalStatus).toBe("published");
    const approvalAfterPublish = await tenantScope(applicationPool!, tenantA).run(
      async (client) => {
        const result = await client.query(
          `SELECT published_version_id, published_at
           FROM approvals WHERE patch_id = $1`,
          [PATCH_A],
        );
        const row = result.rows[0];
        return row === undefined
          ? null
          : {
              published_version_id: row.published_version_id,
              published_at:
                row.published_at instanceof Date
                  ? row.published_at.toISOString()
                  : row.published_at,
            };
      },
    );
    expect(approvalAfterPublish).toMatchObject({
      published_version_id: "v2",
      published_at: PUBLISHED_AT,
    });

    const detailAfterPublish = await applicationPool!
      .connect()
      .then(async (client) => {
        try {
          await client.query("BEGIN");
          await client.query("SET LOCAL ROLE kintsugi_app");
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
          const result = await client.query(
            `SELECT status, published_version_id, published_at
             FROM failures WHERE id = $1`,
            [FAILURE_A],
          );
          await client.query("COMMIT");
          return result.rows[0];
        } finally {
          client.release();
        }
      });
    expect(detailAfterPublish?.status).toBe("published");
    expect(detailAfterPublish?.published_version_id).toBe("v2");

    const verified = await verify.markVerified({
      tenantId: tenantA,
      patchId: PATCH_A,
      verifiedAt: VERIFIED_AT,
      verifiedExecutionId: "exec-new",
      mttrMs: 4_320_000,
      actor: "verify-prod",
    });
    expect(verified.status).toBe("ok");
    if (verified.status !== "ok") return;
    expect(verified.context.status).toBe("verified");
    expect(verified.context.failureStatus).toBe("verified");
    expect(verified.context.verifiedExecutionId).toBe("exec-new");
    expect(verified.context.mttrMs).toBe(4_320_000);
    expect(verified.context.verifiedAt).toBe(VERIFIED_AT);
    const verifiedVerifyContext = await verify.findContext(tenantA, PATCH_A);
    expect(verifiedVerifyContext).toMatchObject({
      id: PATCH_A,
      failureId: FAILURE_A,
      status: "verified",
      failureStatus: "verified",
      verifiedExecutionId: "exec-new",
    });
    const verifiedByFailure = await verify.findLatestForFailure(
      tenantA,
      FAILURE_A,
    );
    expect(verifiedByFailure).toMatchObject({
      id: PATCH_A,
      failureId: FAILURE_A,
      status: "verified",
    });

    const verifiedContext = await approvals.findPatchContext(tenantA, PATCH_A);
    expect(verifiedContext?.status).toBe("verified");
    expect(verifiedContext?.approvalStatus).toBe("verified");
    const approvalAfterVerify = await tenantScope(applicationPool!, tenantA).run(
      async (client) => {
        const result = await client.query(
          `SELECT status, verified_at, mttr_ms
           FROM approvals WHERE patch_id = $1`,
          [PATCH_A],
        );
        const row = result.rows[0];
        return row === undefined
          ? null
          : {
              status: row.status,
              verified_at:
                row.verified_at instanceof Date
                  ? row.verified_at.toISOString()
                  : row.verified_at,
              mttr_ms: row.mttr_ms,
            };
      },
    );
    expect(approvalAfterVerify).toMatchObject({
      status: "verified",
      verified_at: VERIFIED_AT,
    });
    expect(Number(approvalAfterVerify?.mttr_ms)).toBe(4_320_000);

    const rolled = await approvals.markRolledBack({
      tenantId: tenantA,
      patchId: PATCH_A,
      actor: "owner-1",
      restoredVersionId: "v1",
      publishedVersionId: "v1",
      rolledBackAt: "2026-03-05T10:20:00.000Z",
      publicationStatus: "published",
      snapshotVersionId: "v1",
    });
    expect(rolled.status).toBe("ok");
    if (rolled.status !== "ok") return;
    expect(rolled.context.status).toBe("rolled_back");
    expect(rolled.context.failureStatus).toBe("rolled_back");
    expect(rolled.context.restoredVersionId).toBe("v1");
    expect(rolled.context.approvalStatus).toBe("rolled_back");
    expect(rolled.context.verifiedAt).toBeNull();
    expect(rolled.context.verifiedExecutionId).toBeNull();
    expect(rolled.context.mttrMs).toBeNull();
    const approvalAfterRollback = await tenantScope(applicationPool!, tenantA).run(
      async (client) => {
        const result = await client.query(
          `SELECT rolled_back_at, verified_at, mttr_ms
           FROM approvals WHERE patch_id = $1`,
          [PATCH_A],
        );
        const row = result.rows[0];
        return row === undefined
          ? null
          : {
              rolled_back_at:
                row.rolled_back_at instanceof Date
                  ? row.rolled_back_at.toISOString()
                  : row.rolled_back_at,
              verified_at: row.verified_at,
              mttr_ms: row.mttr_ms,
            };
      },
    );
    expect(approvalAfterRollback).toMatchObject({
      rolled_back_at: "2026-03-05T10:20:00.000Z",
      verified_at: null,
      mttr_ms: null,
    });

    const repeated = await approvals.markRolledBack({
      tenantId: tenantA,
      patchId: PATCH_A,
      actor: "owner-1",
      restoredVersionId: "v9",
      publishedVersionId: "v9",
      rolledBackAt: "2026-03-05T10:45:00.000Z",
      publicationStatus: "published",
      snapshotVersionId: "v1",
    });
    expect(repeated).toEqual({
      status: "invalid_status",
      currentStatus: "rolled_back",
    });
    const rowsAfterRepeat = await tenantScope(applicationPool!, tenantA).run(
      async (client) => {
        const patchRow = (
          await client.query(
            `SELECT rolled_back_at, restored_version_id, published_version_id
             FROM patches WHERE id = $1`,
            [PATCH_A],
          )
        ).rows[0];
        const failureRow = (
          await client.query(
            `SELECT rolled_back_at, restored_version_id, published_version_id
             FROM failures WHERE id = $1`,
            [FAILURE_A],
          )
        ).rows[0];
        const approvalRow = (
          await client.query(
            `SELECT rolled_back_at, published_version_id
             FROM approvals WHERE patch_id = $1`,
            [PATCH_A],
          )
        ).rows[0];
        const iso = (value: unknown) =>
          value instanceof Date ? value.toISOString() : value;
        return {
          patch:
            patchRow === undefined
              ? null
              : {
                  rolled_back_at: iso(patchRow.rolled_back_at),
                  restored_version_id: patchRow.restored_version_id,
                  published_version_id: patchRow.published_version_id,
                },
          failure:
            failureRow === undefined
              ? null
              : {
                  rolled_back_at: iso(failureRow.rolled_back_at),
                  restored_version_id: failureRow.restored_version_id,
                  published_version_id: failureRow.published_version_id,
                },
          approval:
            approvalRow === undefined
              ? null
              : {
                  rolled_back_at: iso(approvalRow.rolled_back_at),
                  published_version_id: approvalRow.published_version_id,
                },
        };
      },
    );
    expect(rowsAfterRepeat).toEqual({
      patch: {
        rolled_back_at: "2026-03-05T10:20:00.000Z",
        restored_version_id: "v1",
        published_version_id: "v1",
      },
      failure: {
        rolled_back_at: "2026-03-05T10:20:00.000Z",
        restored_version_id: "v1",
        published_version_id: "v1",
      },
      approval: {
        rolled_back_at: "2026-03-05T10:20:00.000Z",
        published_version_id: "v1",
      },
    });

    const blockedDismiss = await approvals.markDismissed({
      tenantId: tenantA,
      patchId: PATCH_A,
      actor: "owner-1",
    });
    expect(blockedDismiss).toMatchObject({
      status: "invalid_status",
      currentStatus: "rolled_back",
    });

    const audits = await auditRows(tenantA);
    expect(audits.map((row) => row.action)).toEqual([
      "approve",
      "publish",
      "status_transition",
      "rollback",
    ]);
    expect(audits[1]?.payload).toMatchObject({
      to: "published",
      stage: "approval",
    });
    expect(audits[2]?.payload).toMatchObject({
      to: "verified",
      stage: "verify",
      mttr_ms: 4_320_000,
      verified_execution_id: "exec-new",
    });
    expect(audits[3]?.payload).toMatchObject({
      to: "rolled_back",
      stage: "revert",
      restored_version_id: "v1",
    });
    const auditChain = createAuditService({
      repository: createAuditRepository(applicationPool!),
    });
    expect(await auditChain.verify(tenantA)).toEqual({ valid: true });
  });

  it("persists send-back and dismiss across patch, approval, and failure rows", async () => {
    const approvals = createApprovalRepository(applicationPool!);
    const sent = await approvals.markSentBack({
      tenantId: tenantB,
      patchId: PATCH_B,
      actor: "owner-2",
      message: "needs tests",
    });
    expect(sent.status).toBe("ok");
    if (sent.status === "ok") {
      expect(sent.context.status).toBe("sent_back");
      expect(sent.context.approvalStatus).toBe("sent_back");
      expect(sent.context.failureStatus).toBe("diagnosed");
    }
    const sentBackAudit = await tenantScope(applicationPool!, tenantB).run(
      async (client) => {
        const result = await client.query(
          `SELECT payload FROM audit_events
            WHERE payload->>'patch_id' = $1
              AND action = 'approval_sent_back'`,
          [PATCH_B],
        );
        return result.rows[0]?.payload as Record<string, unknown> | undefined;
      },
    );
    expect(sentBackAudit).toMatchObject({
      from: "patch_ready",
      to: "sent_back",
      failure_from: "patched",
      failure_to: "diagnosed",
    });
    const failureStatus = await tenantScope(applicationPool!, tenantB).run(
      async (client) => {
        const result = await client.query(
          `SELECT status FROM failures WHERE id = $1`,
          [FAILURE_B],
        );
        return result.rows[0]?.status as string | undefined;
      },
    );
    expect(failureStatus).toBe("diagnosed");
    const dismissed = await approvals.markDismissed({
      tenantId: tenantB,
      patchId: PATCH_B,
      actor: "owner-2",
    });
    expect(dismissed.status).toBe("ok");
    if (dismissed.status === "ok") {
      expect(dismissed.context.status).toBe("dismissed");
      expect(dismissed.context.failureStatus).toBe("dismissed");
    }
    const auditChain = createAuditService({
      repository: createAuditRepository(applicationPool!),
    });
    expect(await auditChain.verify(tenantB)).toEqual({ valid: true });
    const crossTenant = await approvals.markSentBack({
      tenantId: tenantA,
      patchId: PATCH_B,
      actor: "owner-1",
    });
    expect(crossTenant.status).toBe("not_found");
  });

  it("persists reject across patch, approval, and failure with audit and RLS", async () => {
    const rejectFailure = "44444444-4444-4444-8444-444444444483";
    const rejectPatch = "99999999-9999-4999-8999-999999999983";
    await seedFailure(tenantA, rejectFailure, "patched");
    await seedPatch(tenantA, rejectPatch, rejectFailure, "patch_ready");
    const approvals = createApprovalRepository(applicationPool!);

    const rejected = await approvals.markRejected({
      tenantId: tenantA,
      patchId: rejectPatch,
      actor: "owner-1",
      reason: "unsafe_change",
      message: "do not publish",
    });
    expect(rejected.status).toBe("ok");
    if (rejected.status !== "ok") return;
    expect(rejected.context).toMatchObject({
      status: "rejected",
      failureStatus: "rejected",
      approvalStatus: "rejected",
    });

    const rows = await tenantScope(applicationPool!, tenantA).run(
      async (client) => {
        const patchRow = (
          await client.query(`SELECT status FROM patches WHERE id = $1`, [
            rejectPatch,
          ])
        ).rows[0];
        const failureRow = (
          await client.query(`SELECT status FROM failures WHERE id = $1`, [
            rejectFailure,
          ])
        ).rows[0];
        const approvalRow = (
          await client.query(
            `SELECT status FROM approvals WHERE patch_id = $1`,
            [rejectPatch],
          )
        ).rows[0];
        const auditRows = (
          await client.query(
            `SELECT action, actor, payload FROM audit_events
              WHERE payload->>'patch_id' = $1
              ORDER BY created_at ASC, id ASC`,
            [rejectPatch],
          )
        ).rows;
        return { patchRow, failureRow, approvalRow, auditRows };
      },
    );
    expect(rows.patchRow?.status).toBe("rejected");
    expect(rows.failureRow?.status).toBe("rejected");
    expect(rows.approvalRow?.status).toBe("rejected");
    expect(rows.auditRows).toHaveLength(1);
    expect(rows.auditRows[0]).toMatchObject({
      action: "reject",
      actor: "owner-1",
      payload: {
        action: "reject",
        event: "approval_rejected",
        stage: "approval",
        from: "patched",
        to: "rejected",
        patch_id: rejectPatch,
        failure_id: rejectFailure,
        reason: "unsafe_change",
        message: "do not publish",
      },
    });

    const idempotent = await approvals.markRejected({
      tenantId: tenantA,
      patchId: rejectPatch,
      actor: "owner-1",
    });
    expect(idempotent.status).toBe("ok");
    if (idempotent.status === "ok") {
      expect(idempotent.context.status).toBe("rejected");
    }
    const auditCount = await tenantScope(applicationPool!, tenantA).run(
      async (client) => {
        const result = await client.query(
          `SELECT count(*)::int AS count FROM audit_events
            WHERE payload->>'patch_id' = $1`,
          [rejectPatch],
        );
        return Number(result.rows[0]?.count ?? 0);
      },
    );
    expect(auditCount).toBe(1);

    const crossTenant = await approvals.markRejected({
      tenantId: tenantB,
      patchId: rejectPatch,
      actor: "owner-2",
    });
    expect(crossTenant.status).toBe("not_found");

    const auditChain = createAuditService({
      repository: createAuditRepository(applicationPool!),
    });
    expect(await auditChain.verify(tenantA)).toEqual({ valid: true });
  });
});
