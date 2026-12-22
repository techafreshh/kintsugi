import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createAuditService } from "../apps/server/src/audit/index.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { createApprovalRepository } from "../apps/server/src/db/approval-repository.js";
import {
  appendAuditEvent,
  createAuditRepository,
} from "../apps/server/src/db/audit-repository.js";
import { createCaptureRepository } from "../apps/server/src/db/capture-repository.js";
import { createDiagnosisRepository } from "../apps/server/src/db/diagnosis-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createPatchPlanRepository } from "../apps/server/src/db/patch-plan-repository.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import {
  createRecurrenceLinker,
  linkFailureRecurrence,
} from "../apps/server/src/db/recurrence-repository.js";
import { createVerifyProdRepository } from "../apps/server/src/db/verify-prod-repository.js";
import { createFailuresRepository } from "../apps/server/src/db/repositories/failures.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import {
  APP_ROLE,
  TENANT_SETTING,
} from "../apps/server/src/db/tenant-context.js";
import {
  createFailureService,
  type RollbackProposal,
} from "../apps/server/src/failures/index.js";
import {
  serializeFailureDetail,
  serializeFailureListEntry,
} from "../apps/server/src/api/failure-view.js";
import type { TimelineNode } from "../apps/server/src/pipeline/timeline.js";

/**
 * Live recurrence contract (issue #413): migration 0018 columns, linking at
 * capture completion/diagnosis/patch persistence and intake, rollback
 * proposal targeting the prior patch, chain-verified audit events, idempotent
 * re-linking, and cross-tenant isolation.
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

const FAILURE_A1 = "44444444-4444-4444-8444-444444444411";
const FAILURE_A2 = "44444444-4444-4444-8444-444444444412";
const FAILURE_A3 = "44444444-4444-4444-8444-444444444413";
const FAILURE_A4 = "44444444-4444-4444-8444-444444444414";
const FAILURE_A5 = "44444444-4444-4444-8444-444444444415";
const FAILURE_B1 = "44444444-4444-4444-8444-444444444421";
const FAILURE_B2 = "44444444-4444-4444-8444-444444444422";
const FAILURE_N1 = "44444444-4444-4444-8444-444444444431";
const FAILURE_N2 = "44444444-4444-4444-8444-444444444432";

const TIMELINE: TimelineNode[] = [
  {
    name: "HTTP Request",
    type: "n8n-nodes-base.httpRequest",
    status: "error",
    items_in: 1,
    items_out: 0,
    error_message: "429 Too Many Requests",
  },
];

const PAYLOAD = {
  lastNodeExecuted: "HTTP Request",
  failure_class: "rate_limit",
};

interface SeedFailureOptions {
  id: string;
  tenantId: string;
  workflowId?: string;
  status?: string;
  timeline?: TimelineNode[] | null;
  payload?: unknown;
  errorMessage?: string;
  createdAt: string;
}

describeLive("failure recurrence against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_recurrence_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let tenantA = "";
  let tenantB = "";
  let patchA = "";
  let patchB = "";

  const failuresRepository = () => createFailuresRepository(applicationPool!);
  const auditService = () =>
    createAuditService({ repository: createAuditRepository(applicationPool!) });

  async function seedFailure(options: SeedFailureOptions): Promise<void> {
    await tenantScope(applicationPool!, options.tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, workflow_id, execution_id, status, payload,
           error_message, timeline, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb,
           $9::timestamptz, $9::timestamptz
         )`,
        [
          options.id,
          options.tenantId,
          options.workflowId ?? "wf-accept-001",
          `exec-${options.id.slice(-4)}-${suffix}`,
          options.status ?? "diagnosing",
          JSON.stringify(options.payload ?? PAYLOAD),
          options.errorMessage ?? "429 Too Many Requests",
          options.timeline === undefined || options.timeline === null
            ? null
            : JSON.stringify(options.timeline),
          options.createdAt,
        ],
      );
    });
  }

  async function recordDiagnosis(
    tenantId: string,
    failureId: string,
    failureClass = "rate_limit",
  ): Promise<string> {
    const outcome = await createDiagnosisRepository(
      applicationPool!,
    ).recordRuleDiagnosis({
      tenantId,
      failureId,
      result: {
        failure_class: failureClass,
        root_cause: `deterministic ${failureClass}`,
        confidence: 0.95,
        rule_hits: [`http_${failureClass}`],
        evidence: [],
        conclusive: true,
        affected_nodes: [],
        recommended_fix: null,
        failureClass,
        rootCause: `deterministic ${failureClass}`,
        ruleHits: [`http_${failureClass}`],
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
    tenantId: string,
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

  async function readStoredProposal(
    tenantId: string,
    failureId: string,
  ): Promise<{
    proposal: RollbackProposal | null;
    proposedAt: string | null;
  }> {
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
    tenantId: string,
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
    tenantId: string,
    failureId: string,
  ): Promise<void> {
    expect(await recurrenceAuditCounts(tenantId, failureId)).toEqual({
      linked: 1,
      proposed: 1,
    });
  }

  async function seedLinkedRecurrence(
    priorId: string,
    laterId: string,
    workflowId: string,
    createdAt: string,
  ): Promise<{ patchId: string }> {
    await seedFailure({
      id: priorId,
      tenantId: tenantA,
      workflowId,
      status: "diagnosing",
      createdAt,
    });
    const diagnosis = await recordDiagnosis(tenantA, priorId);
    const patchId = await recordLowRiskPatch(tenantA, priorId, diagnosis);
    const laterCreatedAt = new Date(
      Date.parse(createdAt) + 10 * 60_000,
    ).toISOString();
    await seedFailure({
      id: laterId,
      tenantId: tenantA,
      workflowId,
      status: "new",
      timeline: null,
      payload: PAYLOAD,
      createdAt: laterCreatedAt,
    });
    await createRecurrenceLinker(applicationPool!)({
      tenantId: tenantA,
      failureId: laterId,
    });
    return { patchId };
  }

  async function serializedDetail(
    tenantId: string,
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
    tenantId: string,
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
      name: "Recurrence Tenant A",
      slug: `recurrence-a-${suffix}`,
    });
    const createdB = await createTenant(admin, {
      name: "Recurrence Tenant B",
      slug: `recurrence-b-${suffix}`,
    });
    tenantA = createdA.id;
    tenantB = createdB.id;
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

  it("links a completed capture to the prior identical fingerprint and proposes rolling back its patch", async () => {
    await seedFailure({
      id: FAILURE_A1,
      tenantId: tenantA,
      createdAt: "2026-05-01T08:00:00.000Z",
    });
    const diagnosisA1 = await recordDiagnosis(tenantA, FAILURE_A1);
    patchA = await recordLowRiskPatch(tenantA, FAILURE_A1, diagnosisA1);

    const first = await failuresRepository().findDetail(tenantA, FAILURE_A1);
    expect(first).not.toBeNull();
    expect(first?.priorFailureId ?? null).toBeNull();
    expect(first?.rollbackProposal ?? null).toBeNull();
    expect(first?.fingerprint).toMatch(/^[0-9a-f]{64}$/);

    await seedFailure({
      id: FAILURE_A2,
      tenantId: tenantA,
      status: "new",
      timeline: null,
      createdAt: "2026-05-01T09:00:00.000Z",
    });
    const completed = await createCaptureRepository(
      applicationPool!,
    ).completeCapture({
      tenantId: tenantA,
      failureId: FAILURE_A2,
      payload: PAYLOAD,
      errorMessage: "429 Too Many Requests",
      payloadObjectKey: `tenant/${tenantA}/${FAILURE_A2}-payload`,
      timeline: TIMELINE,
      timelineObjectKey: `tenant/${tenantA}/${FAILURE_A2}-timeline`,
      executionObjectKey: `tenant/${tenantA}/${FAILURE_A2}-execution`,
      workflowObjectKey: null,
      workflowId: "wf-accept-001",
    });
    expect(completed).toBe(true);

    const second = await failuresRepository().findDetail(tenantA, FAILURE_A2);
    expect(second).not.toBeNull();
    expect(second?.priorFailureId).toBe(FAILURE_A1);
    expect(second?.rollbackProposedAt).not.toBeNull();
    expect(second?.rollbackProposal).toMatchObject({
      status: "proposed",
      action: "rollback",
      reason: "recurrence",
      failure_id: FAILURE_A2,
      prior_failure_id: FAILURE_A1,
      original_failure_id: FAILURE_A1,
      linked_failure_ids: [FAILURE_A1],
      target_failure_id: FAILURE_A1,
      prior_failure_status: "patched",
      patch_id: patchA,
      target_patch_id: patchA,
      prior_patch_id: patchA,
      prior_patch_status: "patch_ready",
      requires_approval: true,
      rollback_endpoint: `/api/patches/${patchA}/rollback`,
    });
    expect(second?.rollbackProposal?.fingerprint).toBe(second?.fingerprint);

    const auditEvents = second?.auditEvents ?? [];
    const linked = auditEvents.filter(
      (event) =>
        event.action === "failure_linked" &&
        (event.payload as Record<string, unknown>).failure_id === FAILURE_A2,
    );
    const proposed = auditEvents.filter(
      (event) =>
        event.action === "rollback_proposed" &&
        (event.payload as Record<string, unknown>).failure_id === FAILURE_A2,
    );
    expect(linked).toHaveLength(1);
    expect(proposed).toHaveLength(1);
    expect(linked[0]?.payload).toMatchObject({
      target: FAILURE_A2,
      failure_id: FAILURE_A2,
      prior_failure_id: FAILURE_A1,
      linked_failure_id: FAILURE_A1,
      recurrence_of: FAILURE_A1,
      previous_failure_id: FAILURE_A1,
      original_failure_id: FAILURE_A1,
      linked_failure_ids: [FAILURE_A1],
      fingerprint: second?.fingerprint,
      action: "failure_linked",
      event: "failure_linked",
      stage: "recurrence",
      rollback_proposed: true,
    });
    expect(proposed[0]?.payload).toMatchObject({
      target: FAILURE_A2,
      failure_id: FAILURE_A2,
      prior_failure_id: FAILURE_A1,
      patch_id: patchA,
      target_patch_id: patchA,
      action: "rollback_proposed",
      event: "rollback_proposed",
      stage: "recurrence",
      rollback_proposed: true,
      rollback_proposal: second?.rollbackProposal,
    });

    // The proposal is advisory: the prior failure/patch status is untouched.
    const prior = await failuresRepository().findDetail(tenantA, FAILURE_A1);
    expect(prior?.status).toBe("patched");
    expect(prior?.patches[0]?.status).toBe("patch_ready");
    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  });

  it("is idempotent across repeated seams and links the third failure to the most recent prior", async () => {
    const before = await auditService().list(tenantA);
    const countFor = (
      events: Awaited<ReturnType<ReturnType<typeof auditService>["list"]>>,
      action: string,
      failureId: string,
    ) =>
      events.filter(
        (event) =>
          event.action === action &&
          (event.payload as Record<string, unknown>).failure_id === failureId,
      ).length;
    expect(countFor(before, "failure_linked", FAILURE_A2)).toBe(1);
    expect(countFor(before, "rollback_proposed", FAILURE_A2)).toBe(1);

    // Re-running link and then the diagnosis/patch persistence seams on the
    // same unchanged failure must not append duplicate recurrence events.
    await tenantScope(applicationPool!, tenantA).run((client) =>
      linkFailureRecurrence(client, {
        tenantId: tenantA,
        failureId: FAILURE_A2,
      }),
    );
    const diagnosisA2 = await recordDiagnosis(tenantA, FAILURE_A2);
    patchB = await recordLowRiskPatch(tenantA, FAILURE_A2, diagnosisA2);
    const after = await auditService().list(tenantA);
    expect(countFor(after, "failure_linked", FAILURE_A2)).toBe(1);
    expect(countFor(after, "rollback_proposed", FAILURE_A2)).toBe(1);

    await seedFailure({
      id: FAILURE_A3,
      tenantId: tenantA,
      createdAt: "2026-05-01T10:00:00.000Z",
    });
    await recordDiagnosis(tenantA, FAILURE_A3);
    const third = await failuresRepository().findDetail(tenantA, FAILURE_A3);
    expect(third?.priorFailureId).toBe(FAILURE_A2);
    const proposal = third?.rollbackProposal as RollbackProposal | null;
    expect(proposal).not.toBeNull();
    expect(proposal?.original_failure_id).toBe(FAILURE_A1);
    expect(proposal?.linked_failure_ids).toEqual([FAILURE_A2, FAILURE_A1]);
    expect([patchA, patchB]).toContain(proposal?.patch_id);
  });

  it("records a proposal with null patch fields when prior failures have no patch", async () => {
    await seedFailure({
      id: FAILURE_N1,
      tenantId: tenantA,
      workflowId: "wf-no-patch",
      createdAt: "2026-05-01T10:10:00.000Z",
    });
    await recordDiagnosis(tenantA, FAILURE_N1);
    await seedFailure({
      id: FAILURE_N2,
      tenantId: tenantA,
      workflowId: "wf-no-patch",
      createdAt: "2026-05-01T10:20:00.000Z",
    });
    await recordDiagnosis(tenantA, FAILURE_N2);
    const second = await failuresRepository().findDetail(tenantA, FAILURE_N2);
    expect(second?.priorFailureId).toBe(FAILURE_N1);
    expect(second?.rollbackProposal).toMatchObject({
      status: "proposed",
      action: "rollback",
      patch_id: null,
      target_patch_id: null,
      prior_patch_id: null,
      prior_patch_status: null,
      rollback_endpoint: null,
      requires_approval: true,
    });
  });

  it("does not link different fingerprints or failures from another tenant", async () => {
    await seedFailure({
      id: FAILURE_A4,
      tenantId: tenantA,
      workflowId: "wf-different",
      status: "diagnosing",
      createdAt: "2026-05-01T11:00:00.000Z",
    });
    await recordDiagnosis(tenantA, FAILURE_A4);
    const different = await failuresRepository().findDetail(tenantA, FAILURE_A4);
    expect(different?.priorFailureId ?? null).toBeNull();
    expect(different?.rollbackProposal ?? null).toBeNull();

    await seedFailure({
      id: FAILURE_B1,
      tenantId: tenantB,
      createdAt: "2026-05-01T11:10:00.000Z",
    });
    await recordDiagnosis(tenantB, FAILURE_B1);
    const tenantBFirst = await failuresRepository().findDetail(tenantB, FAILURE_B1);
    expect(tenantBFirst?.priorFailureId ?? null).toBeNull();
    expect(tenantBFirst?.rollbackProposal ?? null).toBeNull();

    await seedFailure({
      id: FAILURE_B2,
      tenantId: tenantB,
      createdAt: "2026-05-01T11:20:00.000Z",
    });
    await recordDiagnosis(tenantB, FAILURE_B2);
    const tenantBSecond = await failuresRepository().findDetail(tenantB, FAILURE_B2);
    expect(tenantBSecond?.priorFailureId).toBe(FAILURE_B1);
    expect(tenantBSecond?.priorFailureId).not.toBe(FAILURE_A3);
    expect(await auditService().verify(tenantB)).toEqual({ valid: true });
    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  });

  it("links at intake through the tenant-scoped recurrence linker", async () => {
    await seedFailure({
      id: FAILURE_A5,
      tenantId: tenantA,
      status: "new",
      createdAt: "2026-05-01T12:00:00.000Z",
    });
    await createRecurrenceLinker(applicationPool!)({
      tenantId: tenantA,
      failureId: FAILURE_A5,
    });
    const linked = await failuresRepository().findDetail(tenantA, FAILURE_A5);
    expect(linked?.priorFailureId).not.toBeNull();
    expect(linked?.rollbackProposal).not.toBeNull();
    expect(linked?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reconciles a later failure when an earlier fingerprint finalizes after it", async () => {
    const REVERSE_EARLIER = "44444444-4444-4444-8444-444444444451";
    const REVERSE_LATER = "44444444-4444-4444-8444-444444444452";
    const WORKFLOW = "wf-reverse-order";

    await seedFailure({
      id: REVERSE_EARLIER,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "new",
      payload: { lastNodeExecuted: "HTTP Request" },
      createdAt: "2026-05-01T13:00:00.000Z",
    });
    await seedFailure({
      id: REVERSE_LATER,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "diagnosing",
      timeline: TIMELINE,
      createdAt: "2026-05-01T13:10:00.000Z",
    });
    await recordDiagnosis(tenantA, REVERSE_LATER);

    const unlinked = await failuresRepository().findDetail(
      tenantA,
      REVERSE_LATER,
    );
    expect(unlinked?.priorFailureId ?? null).toBeNull();
    expect(unlinked?.rollbackProposal ?? null).toBeNull();

    const captured = await createCaptureRepository(
      applicationPool!,
    ).completeCapture({
      tenantId: tenantA,
      failureId: REVERSE_EARLIER,
      payload: { lastNodeExecuted: "HTTP Request" },
      errorMessage: "429 Too Many Requests",
      payloadObjectKey: `tenant/${tenantA}/${REVERSE_EARLIER}-payload`,
      timeline: TIMELINE,
      timelineObjectKey: `tenant/${tenantA}/${REVERSE_EARLIER}-timeline`,
      executionObjectKey: `tenant/${tenantA}/${REVERSE_EARLIER}-execution`,
      workflowObjectKey: null,
      workflowId: WORKFLOW,
    });
    expect(captured).toBe(true);
    const reverseDiagnosis = await recordDiagnosis(tenantA, REVERSE_EARLIER);
    const reversePatch = await recordLowRiskPatch(
      tenantA,
      REVERSE_EARLIER,
      reverseDiagnosis,
    );

    const linked = await failuresRepository().findDetail(
      tenantA,
      REVERSE_LATER,
    );
    expect(linked?.priorFailureId).toBe(REVERSE_EARLIER);
    expect(linked?.rollbackProposal).toMatchObject({
      failure_id: REVERSE_LATER,
      prior_failure_id: REVERSE_EARLIER,
      patch_id: reversePatch,
      target_patch_id: reversePatch,
      requires_approval: true,
    });
    const linkedEvents = (linked?.auditEvents ?? []).filter(
      (event) =>
        event.action === "failure_linked" &&
        (event.payload as Record<string, unknown>).failure_id === REVERSE_LATER,
    );
    expect(linkedEvents).toHaveLength(1);
    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  });

  it("does not thrash link events when pre-diagnosis fingerprints change", async () => {
    const BURST_PRIOR = "44444444-4444-4444-8444-444444444461";
    const BURST_LATER = "44444444-4444-4444-8444-444444444462";
    const WORKFLOW = "wf-burst-order";

    await seedFailure({
      id: BURST_PRIOR,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "diagnosing",
      timeline: TIMELINE,
      createdAt: "2026-05-01T14:00:00.000Z",
    });
    const priorDiagnosis = await recordDiagnosis(tenantA, BURST_PRIOR);
    const priorPatch = await recordLowRiskPatch(
      tenantA,
      BURST_PRIOR,
      priorDiagnosis,
    );

    await seedFailure({
      id: BURST_LATER,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "new",
      timeline: null,
      payload: {
        lastNodeExecuted: "HTTP Request",
        failure_class: "rate_limit",
      },
      createdAt: "2026-05-01T14:10:00.000Z",
    });
    await createRecurrenceLinker(applicationPool!)({
      tenantId: tenantA,
      failureId: BURST_LATER,
    });
    const countFor = async (action: string) =>
      (await auditService().list(tenantA)).filter(
        (event) =>
          event.action === action &&
          (event.payload as Record<string, unknown>).failure_id === BURST_LATER,
      ).length;
    expect(await countFor("failure_linked")).toBe(1);
    expect(await countFor("rollback_proposed")).toBe(1);

    await createCaptureRepository(applicationPool!).completeCapture({
      tenantId: tenantA,
      failureId: BURST_LATER,
      payload: {
        lastNodeExecuted: "HTTP Request",
        failure_class: "network_error",
      },
      errorMessage: "429 Too Many Requests",
      payloadObjectKey: `tenant/${tenantA}/${BURST_LATER}-payload`,
      timeline: TIMELINE,
      timelineObjectKey: `tenant/${tenantA}/${BURST_LATER}-timeline`,
      executionObjectKey: `tenant/${tenantA}/${BURST_LATER}-execution`,
      workflowObjectKey: null,
      workflowId: WORKFLOW,
    });
    const midCapture = await failuresRepository().findDetail(
      tenantA,
      BURST_LATER,
    );
    expect(midCapture?.priorFailureId).toBe(BURST_PRIOR);
    expect(await countFor("failure_linked")).toBe(1);
    expect(await countFor("rollback_proposed")).toBe(1);

    await recordDiagnosis(tenantA, BURST_LATER);
    const finalized = await failuresRepository().findDetail(
      tenantA,
      BURST_LATER,
    );
    expect(finalized?.priorFailureId).toBe(BURST_PRIOR);
    expect(finalized?.rollbackProposal).toMatchObject({
      patch_id: priorPatch,
      fingerprint: finalized?.fingerprint,
    });
    expect(finalized?.rollbackProposal?.proposed_at).toBe(
      finalized?.rollbackProposedAt,
    );
    expect(await countFor("failure_linked")).toBe(1);
    expect(await countFor("rollback_proposed")).toBe(1);
    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  });

  it("clears later links and appends failure_unlinked when a prior fingerprint changes", async () => {
    const UNLINK_PRIOR = "44444444-4444-4444-8444-444444444471";
    const UNLINK_LATER = "44444444-4444-4444-8444-444444444472";
    const WORKFLOW = "wf-unlink-order";

    await seedFailure({
      id: UNLINK_PRIOR,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "diagnosing",
      timeline: TIMELINE,
      createdAt: "2026-05-01T15:00:00.000Z",
    });
    await seedFailure({
      id: UNLINK_LATER,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "diagnosing",
      timeline: TIMELINE,
      createdAt: "2026-05-01T15:10:00.000Z",
    });
    await recordDiagnosis(tenantA, UNLINK_LATER);
    const linked = await failuresRepository().findDetail(
      tenantA,
      UNLINK_LATER,
    );
    expect(linked?.priorFailureId).toBe(UNLINK_PRIOR);

    await recordDiagnosis(tenantA, UNLINK_PRIOR, "credential_or_permission");

    const cleared = await failuresRepository().findDetail(
      tenantA,
      UNLINK_LATER,
    );
    expect(cleared?.priorFailureId ?? null).toBeNull();
    expect(cleared?.rollbackProposal ?? null).toBeNull();
    const unlinkedEvents = (cleared?.auditEvents ?? []).filter(
      (event) => event.action === "failure_unlinked",
    );
    expect(unlinkedEvents).toHaveLength(1);
    expect(unlinkedEvents[0]?.payload).toMatchObject({
      failure_id: UNLINK_LATER,
      previous_prior_failure_id: UNLINK_PRIOR,
      prior_failure_id: null,
      rollback_withdrawn: true,
    });
    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  });
  it("refreshes a provisional intake proposal when the prior patch lands later", async () => {
    const PROVISIONAL_PRIOR = "44444444-4444-4444-8444-444444444491";
    const PROVISIONAL_LATER = "44444444-4444-4444-8444-444444444492";
    const WORKFLOW = "wf-provisional-refresh";

    await seedFailure({
      id: PROVISIONAL_PRIOR,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "diagnosing",
      createdAt: "2026-05-01T17:00:00.000Z",
    });
    await seedFailure({
      id: PROVISIONAL_LATER,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "new",
      payload: { lastNodeExecuted: "HTTP Request", failure_class: "rate_limit" },
      createdAt: "2026-05-01T17:10:00.000Z",
    });
    await createRecurrenceLinker(applicationPool!)({
      tenantId: tenantA,
      failureId: PROVISIONAL_LATER,
    });
    const initial = await failuresRepository().findDetail(
      tenantA,
      PROVISIONAL_LATER,
    );
    expect(initial?.priorFailureId).toBe(PROVISIONAL_PRIOR);
    expect(initial?.rollbackProposal).toMatchObject({
      patch_id: null,
      rollback_endpoint: null,
    });

    const diagnosis = await recordDiagnosis(tenantA, PROVISIONAL_PRIOR);
    const patch = await recordLowRiskPatch(tenantA, PROVISIONAL_PRIOR, diagnosis);
    const refreshed = await failuresRepository().findDetail(
      tenantA,
      PROVISIONAL_LATER,
    );
    expect(refreshed?.priorFailureId).toBe(PROVISIONAL_PRIOR);
    expect(refreshed?.rollbackProposal).toMatchObject({
      failure_id: PROVISIONAL_LATER,
      prior_failure_id: PROVISIONAL_PRIOR,
      patch_id: patch,
      target_patch_id: patch,
      rollback_endpoint: `/api/patches/${patch}/rollback`,
      requires_approval: true,
    });
    const refreshEvents = (await auditService().list(tenantA)).filter(
      (event) =>
        event.action === "rollback_proposed" &&
        (event.payload as Record<string, unknown>).failure_id ===
          PROVISIONAL_LATER &&
        (event.payload as Record<string, unknown>).patch_id === patch,
    );
    expect(refreshEvents).toHaveLength(1);
    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  });

  it("resolves prior failure and target patch summary statuses from live rows", async () => {
    const LIVE_PRIOR = "44444444-4444-4444-8444-4444444444a1";
    const LIVE_LATER = "44444444-4444-4444-8444-4444444444a2";
    const WORKFLOW = "wf-prior-state-live";

    await seedFailure({
      id: LIVE_PRIOR,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "diagnosing",
      createdAt: "2026-05-01T18:00:00.000Z",
    });
    const diagnosis = await recordDiagnosis(tenantA, LIVE_PRIOR);
    const patch = await recordLowRiskPatch(tenantA, LIVE_PRIOR, diagnosis);
    await seedFailure({
      id: LIVE_LATER,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "new",
      timeline: null,
      payload: PAYLOAD,
      createdAt: "2026-05-01T18:10:00.000Z",
    });
    await createRecurrenceLinker(applicationPool!)({
      tenantId: tenantA,
      failureId: LIVE_LATER,
    });

    const service = createFailureService({ repository: failuresRepository() });
    const initialOutcome = await service.detail(tenantA, LIVE_LATER);
    expect(initialOutcome.ok).toBe(true);
    if (!initialOutcome.ok) throw new Error("detail unavailable");
    const initial = serializeFailureDetail(initialOutcome.failure);
    expect(initial).toMatchObject({
      prior_failure: {
        id: LIVE_PRIOR,
        status: "patched",
        patch_id: patch,
        patch_status: "patch_ready",
      },
    });

    await tenantScope(applicationPool!, tenantA).run(async (client) => {
      await client.query(
        "UPDATE failures SET status = 'published', updated_at = now() WHERE id = $1",
        [LIVE_PRIOR],
      );
      await client.query(
        "UPDATE patches SET status = 'verified', updated_at = now() WHERE id = $1",
        [patch],
      );
    });

    const detailOutcome = await service.detail(tenantA, LIVE_LATER);
    expect(detailOutcome.ok).toBe(true);
    if (!detailOutcome.ok) throw new Error("detail unavailable");
    const detail = serializeFailureDetail(detailOutcome.failure);
    expect(detail).toMatchObject({
      prior_failure: {
        id: LIVE_PRIOR,
        status: "published",
        patch_id: patch,
        patch_status: "verified",
      },
      recurrence: {
        prior_failure: {
          id: LIVE_PRIOR,
          status: "published",
          patch_id: patch,
          patch_status: "verified",
        },
      },
      rollback_proposal: {
        prior_failure_status: "published",
        prior_patch_status: "verified",
      },
    });

    const listOutcome = await service.list(tenantA, { workflow: WORKFLOW });
    expect(listOutcome.ok).toBe(true);
    if (!listOutcome.ok) throw new Error("list unavailable");
    const laterEntry = listOutcome.failures.find(
      (entry) => entry.failure.id === LIVE_LATER,
    );
    expect(laterEntry).toBeDefined();
    if (laterEntry === undefined) throw new Error("later failure missing");
    const listed = serializeFailureListEntry(laterEntry);
    expect(listed).toMatchObject({
      prior_failure: {
        id: LIVE_PRIOR,
        status: "published",
        patch_id: patch,
        patch_status: "verified",
      },
      recurrence: {
        prior_failure: {
          id: LIVE_PRIOR,
          status: "published",
          patch_id: patch,
          patch_status: "verified",
        },
      },
      rollback_proposal: {
        prior_failure_status: "published",
        prior_patch_status: "verified",
      },
    });
  });

  it("refreshes the stored rollback proposal across publish, verify, and rollback seams", async () => {
    const SEAM_PRIOR = "44444444-4444-4444-8444-4444444444c1";
    const SEAM_LATER = "44444444-4444-4444-8444-4444444444c2";
    const WORKFLOW = "wf-status-snapshot-publish";
    const { patchId } = await seedLinkedRecurrence(
      SEAM_PRIOR,
      SEAM_LATER,
      WORKFLOW,
      "2026-05-02T18:00:00.000Z",
    );
    const before = await readStoredProposal(tenantA, SEAM_LATER);
    expect(before.proposal).toMatchObject({
      prior_failure_status: "patched",
      prior_patch_status: "patch_ready",
    });
    expect(before.proposedAt).not.toBeNull();
    const originalProposedAt = before.proposal?.proposed_at;
    const originalCreatedAt = before.proposal?.created_at;
    await expectSingleRecurrenceAudits(tenantA, SEAM_LATER);

    const approvals = createApprovalRepository(applicationPool!);
    const published = await approvals.markPublished({
      tenantId: tenantA,
      patchId,
      actor: "owner-1",
      publishedVersionId: "v2",
      publishedAt: "2026-05-02T18:20:00.000Z",
      publicationStatus: "published",
      snapshotVersionId: "v1",
    });
    expect(published.status).toBe("ok");
    const afterPublish = await readStoredProposal(tenantA, SEAM_LATER);
    expect(afterPublish.proposal).toMatchObject({
      prior_failure_status: "published",
      prior_patch_status: "published",
      proposed_at: originalProposedAt,
      created_at: originalCreatedAt,
    });
    expect(afterPublish.proposedAt).toBe(before.proposedAt);
    await expectSingleRecurrenceAudits(tenantA, SEAM_LATER);
    const publishedDetail = await serializedDetail(tenantA, SEAM_LATER);
    expect(publishedDetail).toMatchObject({
      prior_failure: {
        id: SEAM_PRIOR,
        status: "published",
        patch_id: patchId,
        patch_status: "published",
      },
      rollback_proposal: {
        prior_failure_status: "published",
        prior_patch_status: "published",
        proposed_at: originalProposedAt,
      },
      recurrence: {
        prior_failure: {
          id: SEAM_PRIOR,
          status: "published",
          patch_id: patchId,
          patch_status: "published",
        },
        rollback_proposal: {
          prior_failure_status: "published",
          prior_patch_status: "published",
        },
      },
    });
    const publishedList = await serializedListEntry(
      tenantA,
      WORKFLOW,
      SEAM_LATER,
    );
    expect(publishedList).toMatchObject({
      prior_failure: {
        id: SEAM_PRIOR,
        status: "published",
        patch_id: patchId,
        patch_status: "published",
      },
      rollback_proposal: {
        prior_failure_status: "published",
        prior_patch_status: "published",
      },
    });

    const verify = createVerifyProdRepository(applicationPool!);
    const verified = await verify.markVerified({
      tenantId: tenantA,
      patchId,
      verifiedAt: "2026-05-02T18:30:00.000Z",
      verifiedExecutionId: "exec-verified-431",
      mttrMs: 600_000,
      actor: "verify-prod",
    });
    expect(verified.status).toBe("ok");
    const afterVerify = await readStoredProposal(tenantA, SEAM_LATER);
    expect(afterVerify.proposal).toMatchObject({
      prior_failure_status: "verified",
      prior_patch_status: "verified",
      proposed_at: originalProposedAt,
      created_at: originalCreatedAt,
    });
    await expectSingleRecurrenceAudits(tenantA, SEAM_LATER);
    expect(await serializedDetail(tenantA, SEAM_LATER)).toMatchObject({
      prior_failure: {
        id: SEAM_PRIOR,
        status: "verified",
        patch_id: patchId,
        patch_status: "verified",
      },
      rollback_proposal: {
        prior_failure_status: "verified",
        prior_patch_status: "verified",
      },
      recurrence: {
        rollback_proposal: {
          prior_failure_status: "verified",
          prior_patch_status: "verified",
        },
      },
    });

    const rolledBack = await approvals.markRolledBack({
      tenantId: tenantA,
      patchId,
      actor: "owner-1",
      restoredVersionId: "v1",
      publishedVersionId: "v2",
      rolledBackAt: "2026-05-02T18:40:00.000Z",
      publicationStatus: "published",
      snapshotVersionId: "v1",
    });
    expect(rolledBack.status).toBe("ok");
    const afterRollback = await readStoredProposal(tenantA, SEAM_LATER);
    expect(afterRollback.proposal).toMatchObject({
      prior_failure_status: "rolled_back",
      prior_patch_status: null,
      patch_id: null,
      target_patch_id: null,
      prior_patch_id: null,
      rollback_endpoint: null,
      proposed_at: originalProposedAt,
      created_at: originalCreatedAt,
    });
    expect(afterRollback.proposedAt).toBe(before.proposedAt);
    await expectSingleRecurrenceAudits(tenantA, SEAM_LATER);
    expect(await serializedDetail(tenantA, SEAM_LATER)).toMatchObject({
      prior_failure: {
        id: SEAM_PRIOR,
        status: "rolled_back",
        patch_id: null,
        patch_status: null,
      },
      rollback_proposed: true,
      rollback_patch_id: null,
      rollback_target_patch_id: null,
      rollback_proposal: {
        prior_failure_status: "rolled_back",
        prior_patch_status: null,
      },
      recurrence: {
        prior_failure: {
          id: SEAM_PRIOR,
          status: "rolled_back",
          patch_id: null,
          patch_status: null,
        },
      },
    });
    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  });

  it("refreshes the stored rollback proposal across send-back, dismiss, and failure transitions", async () => {
    const SEND_PRIOR = "44444444-4444-4444-8444-4444444444d1";
    const SEND_LATER = "44444444-4444-4444-8444-4444444444d2";
    const SEND_WORKFLOW = "wf-status-snapshot-send-back";
    const { patchId: sendPatchId } = await seedLinkedRecurrence(
      SEND_PRIOR,
      SEND_LATER,
      SEND_WORKFLOW,
      "2026-05-03T18:00:00.000Z",
    );
    const sendBefore = await readStoredProposal(tenantA, SEND_LATER);
    expect(sendBefore.proposal).toMatchObject({
      prior_failure_status: "patched",
      prior_patch_status: "patch_ready",
    });
    await expectSingleRecurrenceAudits(tenantA, SEND_LATER);

    const approvals = createApprovalRepository(applicationPool!);
    const sentBack = await approvals.markSentBack({
      tenantId: tenantA,
      patchId: sendPatchId,
      actor: "owner-1",
      message: "needs tests",
    });
    expect(sentBack.status).toBe("ok");
    const sendAfter = await readStoredProposal(tenantA, SEND_LATER);
    expect(sendAfter.proposal).toMatchObject({
      prior_failure_status: "diagnosed",
      prior_patch_status: "sent_back",
      proposed_at: sendBefore.proposal?.proposed_at,
      created_at: sendBefore.proposal?.created_at,
    });
    expect(sendAfter.proposedAt).toBe(sendBefore.proposedAt);
    await expectSingleRecurrenceAudits(tenantA, SEND_LATER);
    expect(await serializedDetail(tenantA, SEND_LATER)).toMatchObject({
      prior_failure: {
        id: SEND_PRIOR,
        status: "diagnosed",
        patch_id: sendPatchId,
        patch_status: "sent_back",
      },
      rollback_proposal: {
        prior_failure_status: "diagnosed",
        prior_patch_status: "sent_back",
      },
      recurrence: {
        prior_failure: {
          id: SEND_PRIOR,
          status: "diagnosed",
          patch_status: "sent_back",
        },
        rollback_proposal: {
          prior_failure_status: "diagnosed",
          prior_patch_status: "sent_back",
        },
      },
    });

    const DISMISS_PRIOR = "44444444-4444-4444-8444-4444444444e1";
    const DISMISS_LATER = "44444444-4444-4444-8444-4444444444e2";
    const DISMISS_WORKFLOW = "wf-status-snapshot-dismiss";
    const { patchId: dismissPatchId } = await seedLinkedRecurrence(
      DISMISS_PRIOR,
      DISMISS_LATER,
      DISMISS_WORKFLOW,
      "2026-05-04T18:00:00.000Z",
    );
    const dismissBefore = await readStoredProposal(tenantA, DISMISS_LATER);
    const dismissed = await approvals.markDismissed({
      tenantId: tenantA,
      patchId: dismissPatchId,
      actor: "owner-1",
    });
    expect(dismissed.status).toBe("ok");
    const dismissAfter = await readStoredProposal(tenantA, DISMISS_LATER);
    expect(dismissAfter.proposal).toMatchObject({
      prior_failure_status: "dismissed",
      prior_patch_status: null,
      patch_id: null,
      target_patch_id: null,
      prior_patch_id: null,
      rollback_endpoint: null,
      proposed_at: dismissBefore.proposal?.proposed_at,
      created_at: dismissBefore.proposal?.created_at,
    });
    expect(dismissAfter.proposedAt).toBe(dismissBefore.proposedAt);
    await expectSingleRecurrenceAudits(tenantA, DISMISS_LATER);
    expect(await serializedDetail(tenantA, DISMISS_LATER)).toMatchObject({
      prior_failure: {
        id: DISMISS_PRIOR,
        status: "dismissed",
        patch_id: null,
        patch_status: null,
      },
      rollback_proposed: true,
      rollback_patch_id: null,
      rollback_target_patch_id: null,
      rollback_proposal: {
        prior_failure_status: "dismissed",
        prior_patch_status: null,
      },
      recurrence: {
        prior_failure: {
          id: DISMISS_PRIOR,
          status: "dismissed",
          patch_status: null,
        },
      },
    });

    const TRANSITION_PRIOR = "44444444-4444-4444-8444-4444444444f1";
    const TRANSITION_LATER = "44444444-4444-4444-8444-4444444444f2";
    const TRANSITION_WORKFLOW = "wf-status-snapshot-transition";
    const { patchId: transitionPatchId } = await seedLinkedRecurrence(
      TRANSITION_PRIOR,
      TRANSITION_LATER,
      TRANSITION_WORKFLOW,
      "2026-05-05T18:00:00.000Z",
    );
    const transitionBefore = await readStoredProposal(
      tenantA,
      TRANSITION_LATER,
    );
    const transitioned = await failuresRepository().applyStatusTransition({
      tenantId: tenantA,
      failureId: TRANSITION_PRIOR,
      expectedStatus: "patched",
      nextStatus: "flagged",
      stage: "api",
    });
    expect(transitioned.status).toBe("ok");
    const transitionAfter = await readStoredProposal(
      tenantA,
      TRANSITION_LATER,
    );
    expect(transitionAfter.proposal).toMatchObject({
      prior_failure_status: "flagged",
      prior_patch_status: "patch_ready",
      proposed_at: transitionBefore.proposal?.proposed_at,
      created_at: transitionBefore.proposal?.created_at,
    });
    expect(transitionAfter.proposedAt).toBe(transitionBefore.proposedAt);
    await expectSingleRecurrenceAudits(tenantA, TRANSITION_LATER);
    expect(await serializedDetail(tenantA, TRANSITION_LATER)).toMatchObject({
      prior_failure: {
        id: TRANSITION_PRIOR,
        status: "flagged",
        patch_id: transitionPatchId,
        patch_status: "patch_ready",
      },
      rollback_proposal: {
        prior_failure_status: "flagged",
        prior_patch_status: "patch_ready",
      },
      recurrence: {
        prior_failure: {
          id: TRANSITION_PRIOR,
          status: "flagged",
          patch_status: "patch_ready",
        },
        rollback_proposal: {
          prior_failure_status: "flagged",
          prior_patch_status: "patch_ready",
        },
      },
    });
    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  });

  it("clears recurrence link and rollback proposal when the prior failure is deleted", async () => {
    const DELETE_PRIOR = "44444444-4444-4444-8444-4444444444b1";
    const DELETE_LATER = "44444444-4444-4444-8444-4444444444b2";
    const WORKFLOW = "wf-delete-orphan-proposal";

    await seedFailure({
      id: DELETE_PRIOR,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "diagnosing",
      createdAt: "2026-05-01T19:00:00.000Z",
    });
    const diagnosis = await recordDiagnosis(tenantA, DELETE_PRIOR);
    const patch = await recordLowRiskPatch(tenantA, DELETE_PRIOR, diagnosis);
    await seedFailure({
      id: DELETE_LATER,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "new",
      timeline: null,
      payload: PAYLOAD,
      createdAt: "2026-05-01T19:10:00.000Z",
    });
    await createRecurrenceLinker(applicationPool!)({
      tenantId: tenantA,
      failureId: DELETE_LATER,
    });

    const before = await failuresRepository().findDetail(tenantA, DELETE_LATER);
    expect(before?.priorFailureId).toBe(DELETE_PRIOR);
    expect(before?.rollbackProposal).toMatchObject({
      prior_failure_id: DELETE_PRIOR,
      patch_id: patch,
    });
    expect(before?.rollbackProposedAt).not.toBeNull();

    await createCaptureRepository(applicationPool!).deleteFailure(
      tenantA,
      DELETE_PRIOR,
    );

    const raw = await tenantScope(applicationPool!, tenantA).run(
      async (client) =>
        client.query(
          `SELECT prior_failure_id, rollback_proposal, rollback_proposed_at
           FROM failures WHERE id = $1`,
          [DELETE_LATER],
        ),
    );
    expect(raw.rows).toHaveLength(1);
    expect(raw.rows[0]?.prior_failure_id).toBeNull();
    expect(raw.rows[0]?.rollback_proposal).toBeNull();
    expect(raw.rows[0]?.rollback_proposed_at).toBeNull();

    const cleared = {
      id: DELETE_LATER,
      prior_failure_id: null,
      linked_failure_id: null,
      recurrence_of: null,
      previous_failure_id: null,
      original_failure_id: null,
      first_failure_id: null,
      root_failure_id: null,
      linked_failure_ids: [],
      prior_failure: null,
      rollback_proposal: null,
      rollback_proposed: false,
      rollback_proposed_at: null,
      rollback_patch_id: null,
      rollback_target_patch_id: null,
      recurrence: {
        prior_failure_id: null,
        linked_failure_id: null,
        recurrence_of: null,
        previous_failure_id: null,
        original_failure_id: null,
        first_failure_id: null,
        root_failure_id: null,
        linked_failure_ids: [],
        prior_failure: null,
        rollback_proposal: null,
        rollback_proposed: false,
        rollback_proposed_at: null,
        rollback_patch_id: null,
        rollback_target_patch_id: null,
      },
    };

    const service = createFailureService({ repository: failuresRepository() });
    const detailOutcome = await service.detail(tenantA, DELETE_LATER);
    expect(detailOutcome.ok).toBe(true);
    if (!detailOutcome.ok) throw new Error("detail unavailable");
    expect(serializeFailureDetail(detailOutcome.failure)).toMatchObject(cleared);

    const listOutcome = await service.list(tenantA, { workflow: WORKFLOW });
    expect(listOutcome.ok).toBe(true);
    if (!listOutcome.ok) throw new Error("list unavailable");
    const laterEntry = listOutcome.failures.find(
      (entry) => entry.failure.id === DELETE_LATER,
    );
    expect(laterEntry).toBeDefined();
    if (laterEntry === undefined) throw new Error("later failure missing");
    expect(serializeFailureListEntry(laterEntry)).toMatchObject(cleared);

    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  });

  it("takes failure row locks before the tenant audit lock so concurrent writes do not deadlock", async () => {
    const LOCK_PRIOR = "44444444-4444-4444-8444-444444444481";
    const LOCK_LATER = "44444444-4444-4444-8444-444444444482";
    const WORKFLOW = "wf-lock-order";

    await seedFailure({
      id: LOCK_PRIOR,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "diagnosing",
      createdAt: "2026-05-01T16:00:00.000Z",
    });
    const diagnosis = await recordDiagnosis(tenantA, LOCK_PRIOR);
    await seedFailure({
      id: LOCK_LATER,
      tenantId: tenantA,
      workflowId: WORKFLOW,
      status: "new",
      timeline: null,
      payload: { lastNodeExecuted: "HTTP Request", failure_class: "rate_limit" },
      createdAt: "2026-05-01T16:10:00.000Z",
    });

    const blocker = await applicationPool!.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query(`SET LOCAL ROLE ${APP_ROLE}`);
      await blocker.query(
        `SELECT set_config('${TENANT_SETTING}', $1, true)`,
        [tenantA],
      );
      await blocker.query(
        "SELECT id FROM failures WHERE id = $1 FOR UPDATE",
        [LOCK_LATER],
      );

      const patchPromise = createPatchPlanRepository(
        applicationPool!,
      ).recordPatch({
        tenantId: tenantA,
        failureId: LOCK_PRIOR,
        diagnosisId: diagnosis,
        riskLevel: "low",
        patch: { ops: [{ op: "set_retry" }] },
      });
      await new Promise((resolve) => setTimeout(resolve, 250));
      // With the audit advisory lock taken before later failure row locks,
      // this append deadlocks with recordPatch's reconcile step.
      await appendAuditEvent(blocker, {
        tenantId: tenantA,
        actor: "test",
        action: "recurrence_lock_probe",
        payload: { failure_id: LOCK_LATER, stage: "test" },
      });
      await blocker.query("COMMIT");
      const outcome = await patchPromise;
      expect(outcome.status).toBe("recorded");
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }

    const linked = await failuresRepository().findDetail(tenantA, LOCK_LATER);
    expect(linked?.priorFailureId).toBe(LOCK_PRIOR);
    expect(await auditService().verify(tenantA)).toEqual({ valid: true });
  }, 15_000);
});
