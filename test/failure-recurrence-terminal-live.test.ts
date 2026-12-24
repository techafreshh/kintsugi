import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createAuditService } from "../apps/server/src/audit/index.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { createApprovalRepository } from "../apps/server/src/db/approval-repository.js";
import { createAuditRepository } from "../apps/server/src/db/audit-repository.js";
import { createDiagnosisRepository } from "../apps/server/src/db/diagnosis-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createPatchPlanRepository } from "../apps/server/src/db/patch-plan-repository.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createRecurrenceLinker } from "../apps/server/src/db/recurrence-repository.js";
import { createFailuresRepository } from "../apps/server/src/db/repositories/failures.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import {
  createFailureService,
  type RollbackProposal,
} from "../apps/server/src/failures/index.js";
import {
  serializeFailureDetail,
  serializeFailureListEntry,
} from "../apps/server/src/api/failure-view.js";

/**
 * Terminal prior patch targeting (issue #433, issue #518): patches that are
 * rejected, dismissed, rolled back, or sent back are never rollback targets,
 * and a status seam that makes an already-proposed target terminal withdraws
 * it without resetting timestamps or appending recurrence audits.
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

const PAYLOAD = {
  lastNodeExecuted: "HTTP Request",
  failure_class: "rate_limit",
};

interface SeedFailureOptions {
  id: string;
  workflowId: string;
  status?: string;
  createdAt: string;
}

interface StoredProposal {
  proposal: RollbackProposal | null;
  proposedAt: string | null;
}

describeLive("terminal recurrence rollback targeting against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_recurrence_terminal_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let tenantId = "";

  const failuresRepository = () => createFailuresRepository(applicationPool!);
  const auditService = () =>
    createAuditService({ repository: createAuditRepository(applicationPool!) });

  async function seedFailure(options: SeedFailureOptions): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, workflow_id, execution_id, status, payload,
           error_message, timeline, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6::jsonb, $7, NULL,
           $8::timestamptz, $8::timestamptz
         )`,
        [
          options.id,
          tenantId,
          options.workflowId,
          `exec-${options.id}`,
          options.status ?? "diagnosing",
          JSON.stringify(PAYLOAD),
          "429 Too Many Requests",
          options.createdAt,
        ],
      );
    });
  }

  async function recordDiagnosis(failureId: string): Promise<string> {
    const outcome = await createDiagnosisRepository(
      applicationPool!,
    ).recordRuleDiagnosis({
      tenantId,
      failureId,
      result: {
        failure_class: "rate_limit",
        root_cause: "deterministic rate_limit",
        confidence: 0.95,
        rule_hits: ["http_rate_limit"],
        evidence: [],
        conclusive: true,
        affected_nodes: [],
        recommended_fix: null,
        failureClass: "rate_limit",
        rootCause: "deterministic rate_limit",
        ruleHits: ["http_rate_limit"],
        evidencePointers: [],
        affectedNodes: [],
        recommendedFix: null,
      },
      model: null,
      mode: "rules",
    });
    expect(outcome.status).toBe("recorded");
    if (outcome.status !== "recorded") throw new Error("diagnosis not recorded");
    return outcome.diagnosisId;
  }

  async function recordLowRiskPatch(
    failureId: string,
    diagnosisId: string,
  ): Promise<string> {
    const outcome = await createPatchPlanRepository(
      applicationPool!,
    ).recordPatch({
      tenantId,
      failureId,
      diagnosisId,
      riskLevel: "low",
      patch: { ops: [{ op: "set_retry" }] },
    });
    expect(outcome.status).toBe("recorded");
    if (outcome.status !== "recorded") throw new Error("patch not recorded");
    return outcome.patch.id;
  }

  async function setTerminal(
    failureId: string,
    patchId: string,
    status: string,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `UPDATE patches SET status = $2, updated_at = now() WHERE id = $1`,
        [patchId, status],
      );
      await client.query(
        `UPDATE failures SET status = $2, updated_at = now() WHERE id = $1`,
        [failureId, status],
      );
    });
  }

  async function readStoredProposal(
    failureId: string,
  ): Promise<StoredProposal> {
    const result = await tenantScope(applicationPool!, tenantId).run(
      (client) =>
        client.query(
          `SELECT rollback_proposal, rollback_proposed_at
             FROM failures WHERE id = $1`,
          [failureId],
        ),
    );
    const row = result.rows[0];
    if (row === undefined) return { proposal: null, proposedAt: null };
    const raw = row.rollback_proposal;
    const proposal =
      raw === null || raw === undefined
        ? null
        : typeof raw === "string"
          ? (JSON.parse(raw) as RollbackProposal)
          : (raw as RollbackProposal);
    const rawProposedAt = row.rollback_proposed_at;
    const proposedAt =
      rawProposedAt === null || rawProposedAt === undefined
        ? null
        : rawProposedAt instanceof Date
          ? rawProposedAt.toISOString()
          : String(rawProposedAt);
    return { proposal, proposedAt };
  }

  async function recurrenceAuditCounts(
    failureId: string,
  ): Promise<{ linked: number; proposed: number }> {
    const result = await tenantScope(applicationPool!, tenantId).run(
      (client) =>
        client.query(
          `SELECT action, count(*)::int AS count
             FROM audit_events
            WHERE action IN ('failure_linked', 'rollback_proposed')
              AND payload->>'failure_id' = $1
            GROUP BY action`,
          [failureId],
        ),
    );
    let linked = 0;
    let proposed = 0;
    for (const row of result.rows) {
      if (row.action === "failure_linked") linked = Number(row.count);
      if (row.action === "rollback_proposed") proposed = Number(row.count);
    }
    return { linked, proposed };
  }

  async function expectSingleRecurrenceAudits(
    failureId: string,
  ): Promise<void> {
    expect(await recurrenceAuditCounts(failureId)).toEqual({
      linked: 1,
      proposed: 1,
    });
  }

  async function readProposedAuditPayload(
    failureId: string,
  ): Promise<Record<string, unknown>> {
    const result = await tenantScope(applicationPool!, tenantId).run(
      (client) =>
        client.query(
          `SELECT payload
             FROM audit_events
            WHERE action = 'rollback_proposed'
              AND payload->>'failure_id' = $1
            ORDER BY created_at DESC, id DESC
            LIMIT 1`,
          [failureId],
        ),
    );
    expect(result.rows).toHaveLength(1);
    const raw = result.rows[0]?.payload;
    return typeof raw === "string"
      ? (JSON.parse(raw) as Record<string, unknown>)
      : ((raw ?? {}) as Record<string, unknown>);
  }

  async function seedLinkedRecurrence(
    workflowId: string,
    createdAt: string,
    terminalStatus?: string,
  ): Promise<{ priorId: string; laterId: string; patchId: string }> {
    const priorId = randomUUID();
    const laterId = randomUUID();
    await seedFailure({
      id: priorId,
      workflowId,
      status: "diagnosing",
      createdAt,
    });
    const diagnosis = await recordDiagnosis(priorId);
    const patchId = await recordLowRiskPatch(priorId, diagnosis);
    if (terminalStatus !== undefined) {
      await setTerminal(priorId, patchId, terminalStatus);
    }
    const laterCreatedAt = new Date(
      Date.parse(createdAt) + 10 * 60_000,
    ).toISOString();
    await seedFailure({
      id: laterId,
      workflowId,
      status: "new",
      createdAt: laterCreatedAt,
    });
    await createRecurrenceLinker(applicationPool!)({
      tenantId,
      failureId: laterId,
    });
    return { priorId, laterId, patchId };
  }

  async function serializedDetail(
    failureId: string,
  ): Promise<Record<string, unknown>> {
    const outcome = await createFailureService({
      repository: failuresRepository(),
    }).detail(tenantId, failureId);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("detail unavailable");
    return serializeFailureDetail(outcome.failure);
  }

  async function serializedListEntry(
    workflowId: string,
    failureId: string,
  ): Promise<Record<string, unknown>> {
    const outcome = await createFailureService({
      repository: failuresRepository(),
    }).list(tenantId, { workflow: workflowId });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("list unavailable");
    const entry = outcome.failures.find(
      (item) => item.failure.id === failureId,
    );
    if (entry === undefined) throw new Error("listed failure missing");
    return { ...serializeFailureListEntry(entry) };
  }

  async function expectWithdrawnProposal(
    params: {
      priorId: string;
      laterId: string;
      workflowId: string;
      status: string;
      before: StoredProposal;
    },
  ): Promise<void> {
    const { priorId, laterId, workflowId, status, before } = params;
    const after = await readStoredProposal(laterId);
    expect(after.proposal).toMatchObject({
      status: "proposed",
      action: "rollback",
      prior_failure_id: priorId,
      original_failure_id: priorId,
      target_failure_id: priorId,
      prior_failure_status: status,
      patch_id: null,
      target_patch_id: null,
      prior_patch_id: null,
      prior_patch_status: null,
      rollback_endpoint: null,
      proposed_at: before.proposal?.proposed_at,
      created_at: before.proposal?.created_at,
    });
    expect(after.proposedAt).toBe(before.proposedAt);
    await expectSingleRecurrenceAudits(laterId);

    const detailExpectation = {
      prior_failure_id: priorId,
      prior_failure: {
        id: priorId,
        status,
        patch_id: null,
        patch_status: null,
      },
      rollback_proposed: true,
      rollback_proposed_at: before.proposedAt,
      rollback_patch_id: null,
      rollback_target_patch_id: null,
      rollback_proposal: {
        prior_failure_id: priorId,
        prior_failure_status: status,
        patch_id: null,
        target_patch_id: null,
        prior_patch_id: null,
        prior_patch_status: null,
        rollback_endpoint: null,
      },
    };
    expect(await serializedDetail(laterId)).toMatchObject(detailExpectation);
    expect(await serializedListEntry(workflowId, laterId)).toMatchObject(
      detailExpectation,
    );
    expect(await auditService().verify(tenantId)).toEqual({ valid: true });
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
    const created = await createTenant(admin, {
      name: "Recurrence Terminal Tenant",
      slug: `recurrence-terminal-${suffix}`,
    });
    tenantId = created.id;
  }, 60_000);

  afterAll(async () => {
    if (applicationPool !== undefined) {
      await applicationPool.end().catch(() => undefined);
    }
    if (adminPool !== undefined) await adminPool.end().catch(() => undefined);
    if (baseAdminPool !== undefined) {
      await baseAdminPool
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
      await baseAdminPool.end().catch(() => undefined);
    }
  }, 30_000);

  it("links a recurrence with a null-target proposal when the only prior patch is terminal", async () => {
    for (const status of [
      "rejected",
      "dismissed",
      "rolled_back",
      "sent_back",
    ]) {
      const workflowId = `wf-terminal-link-${status}-${suffix}`;
      const { priorId, laterId } = await seedLinkedRecurrence(
        workflowId,
        "2026-05-06T10:00:00.000Z",
        status,
      );
      const stored = await readStoredProposal(laterId);
      expect(stored.proposal).toMatchObject({
        status: "proposed",
        action: "rollback",
        prior_failure_id: priorId,
        original_failure_id: priorId,
        linked_failure_ids: [priorId],
        target_failure_id: priorId,
        prior_failure_status: status,
        patch_id: null,
        target_patch_id: null,
        prior_patch_id: null,
        prior_patch_status: null,
        rollback_endpoint: null,
        requires_approval: true,
        message: `Recurring failure matches prior failure ${priorId}; no prior patch is available for rollback.`,
      });
      expect(stored.proposedAt).not.toBeNull();
      await expectSingleRecurrenceAudits(laterId);
      const audit = await readProposedAuditPayload(laterId);
      expect(audit).toMatchObject({
        patch_id: null,
        target_patch_id: null,
        prior_patch_id: null,
        prior_patch_status: null,
        rollback_proposed: true,
        rollback_proposal: {
          patch_id: null,
          rollback_endpoint: null,
        },
      });
      const detail = await serializedDetail(laterId);
      expect(detail).toMatchObject({
        prior_failure_id: priorId,
        prior_failure: {
          id: priorId,
          status,
          patch_id: null,
          patch_status: null,
        },
        rollback_proposed: true,
        rollback_patch_id: null,
        rollback_target_patch_id: null,
        rollback_proposal: {
          patch_id: null,
          target_patch_id: null,
          prior_patch_id: null,
          prior_patch_status: null,
          rollback_endpoint: null,
        },
      });
      const listed = await serializedListEntry(workflowId, laterId);
      expect(listed).toMatchObject({
        prior_failure_id: priorId,
        rollback_proposed: true,
        rollback_patch_id: null,
        rollback_target_patch_id: null,
        rollback_proposal: { patch_id: null, rollback_endpoint: null },
      });
    }
    expect(await auditService().verify(tenantId)).toEqual({ valid: true });
  });

  it("withdraws an already-proposed target when it is dismissed or rejected", async () => {
    const approvals = createApprovalRepository(applicationPool!);
    for (const status of ["dismissed", "rejected"]) {
      const workflowId = `wf-terminal-seam-${status}-${suffix}`;
      const { priorId, laterId, patchId } = await seedLinkedRecurrence(
        workflowId,
        "2026-05-07T10:00:00.000Z",
      );
      const before = await readStoredProposal(laterId);
      expect(before.proposal).toMatchObject({
        patch_id: patchId,
        prior_patch_status: "patch_ready",
      });
      const outcome =
        status === "dismissed"
          ? await approvals.markDismissed({
              tenantId,
              patchId,
              actor: "owner-1",
            })
          : await approvals.markRejected({
              tenantId,
              patchId,
              actor: "owner-1",
              reason: "not safe",
            });
      expect(outcome.status).toBe("ok");
      await expectWithdrawnProposal({
        priorId,
        laterId,
        workflowId,
        status,
        before,
      });
    }
  });

  it("withdraws an already-proposed target when it is rolled back", async () => {
    const workflowId = `wf-terminal-seam-rolled-back-${suffix}`;
    const { priorId, laterId } = await seedLinkedRecurrence(
      workflowId,
      "2026-05-08T10:00:00.000Z",
    );
    const before = await readStoredProposal(laterId);
    const approvals = createApprovalRepository(applicationPool!);
    const published = await approvals.markPublished({
      tenantId,
      patchId: before.proposal!.patch_id!,
      actor: "owner-1",
      publishedVersionId: "v2",
      publishedAt: "2026-05-08T10:20:00.000Z",
      publicationStatus: "published",
      snapshotVersionId: "v1",
    });
    expect(published.status).toBe("ok");
    const rolledBack = await approvals.markRolledBack({
      tenantId,
      patchId: before.proposal!.patch_id!,
      actor: "owner-1",
      restoredVersionId: "v1",
      publishedVersionId: "v2",
      rolledBackAt: "2026-05-08T10:40:00.000Z",
      publicationStatus: "published",
      snapshotVersionId: "v1",
    });
    expect(rolledBack.status).toBe("ok");
    await expectWithdrawnProposal({
      priorId,
      laterId,
      workflowId,
      status: "rolled_back",
      before,
    });
  });

  it("withdraws an already-proposed target when it is sent back", async () => {
    const workflowId = `wf-terminal-seam-sent-back-${suffix}`;
    const { priorId, laterId, patchId } = await seedLinkedRecurrence(
      workflowId,
      "2026-05-10T10:00:00.000Z",
    );
    const before = await readStoredProposal(laterId);
    expect(before.proposal).toMatchObject({
      patch_id: patchId,
      prior_patch_status: "patch_ready",
    });
    const sentBack = await createApprovalRepository(
      applicationPool!,
    ).markSentBack({
      tenantId,
      patchId,
      actor: "owner-1",
      message: "needs tests",
    });
    expect(sentBack.status).toBe("ok");
    await expectWithdrawnProposal({
      priorId,
      laterId,
      workflowId,
      status: "diagnosed",
      before,
    });
  });

  it("targets an older active patch while keeping the newer failure as the prior link", async () => {
    const workflowId = `wf-terminal-mixed-${suffix}`;
    const olderId = randomUUID();
    const newerId = randomUUID();
    const currentId = randomUUID();
    await seedFailure({
      id: olderId,
      workflowId,
      status: "diagnosing",
      createdAt: "2026-05-09T08:00:00.000Z",
    });
    const olderDiagnosis = await recordDiagnosis(olderId);
    const olderPatch = await recordLowRiskPatch(olderId, olderDiagnosis);
    await seedFailure({
      id: newerId,
      workflowId,
      status: "diagnosing",
      createdAt: "2026-05-09T09:00:00.000Z",
    });
    const newerDiagnosis = await recordDiagnosis(newerId);
    const newerPatch = await recordLowRiskPatch(newerId, newerDiagnosis);
    await setTerminal(newerId, newerPatch, "rolled_back");
    await seedFailure({
      id: currentId,
      workflowId,
      status: "new",
      createdAt: "2026-05-09T11:00:00.000Z",
    });
    await createRecurrenceLinker(applicationPool!)({
      tenantId,
      failureId: currentId,
    });

    const stored = await readStoredProposal(currentId);
    expect(stored.proposal).toMatchObject({
      prior_failure_id: newerId,
      original_failure_id: olderId,
      linked_failure_ids: [newerId, olderId],
      target_failure_id: olderId,
      prior_failure_status: "rolled_back",
      patch_id: olderPatch,
      target_patch_id: olderPatch,
      prior_patch_id: olderPatch,
      prior_patch_status: "patch_ready",
      rollback_endpoint: `/api/patches/${olderPatch}/rollback`,
    });
    await expectSingleRecurrenceAudits(currentId);
    const detail = await serializedDetail(currentId);
    expect(detail).toMatchObject({
      prior_failure_id: newerId,
      original_failure_id: olderId,
      rollback_patch_id: olderPatch,
      rollback_target_patch_id: olderPatch,
      prior_failure: {
        id: newerId,
        status: "rolled_back",
        patch_id: olderPatch,
        patch_status: "patch_ready",
      },
      rollback_proposal: {
        prior_failure_id: newerId,
        target_failure_id: olderId,
        patch_id: olderPatch,
      },
    });
    const listed = await serializedListEntry(workflowId, currentId);
    expect(listed).toMatchObject({
      prior_failure_id: newerId,
      rollback_patch_id: olderPatch,
      prior_failure: { id: newerId, patch_id: olderPatch },
    });
    expect(await auditService().verify(tenantId)).toEqual({ valid: true });
  });
});
