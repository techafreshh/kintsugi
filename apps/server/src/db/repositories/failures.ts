/**
 * Failure API persistence (issue #93): tenant-scoped list filters, detail
 * bundle reads (latest diagnosis, patches, replays, audit events), and locked
 * status transitions that append one `audit_events` `status_transition` row.
 * All SQL runs under `tenantScope`; RLS is the isolation authority.
 */
import type { TimelineNode } from "../../pipeline/timeline.js";
import {
  isFailureId,
  normalizeStatus,
  type FailureAuditEvent,
  type FailureDetailData,
  type FailureListFilters,
  type FailureListRow,
  type FailurePatch,
  type FailurePriorState,
  type FailureRecord,
  type FailureRepository,
  type RollbackProposal,
  type StatusTransitionInput,
  type StatusTransitionResult,
} from "../../failures/index.js";
import { appendAuditEvent } from "../audit-repository.js";
import { DIAGNOSIS_COLUMNS, mapDiagnosis } from "../diagnosis-mappers.js";
import { listLlmTracesForFailure } from "../llm-trace-repository.js";
import {
  emitRecurrenceAudits,
  prepareRecurrenceRefresh,
} from "../recurrence-repository.js";
import { mapReplayRow, REPLAY_COLUMNS } from "../replay-mappers.js";
import type { TenantClient, TenantPool } from "../tenant-context.js";
import { tenantScope } from "../tenant.js";

const FAILURE_COLUMNS = `id, tenant_id, instance_id, workflow_id, execution_id,
  status, payload, error_message, artifact_key, payload_object_key, timeline,
  timeline_object_key, execution_object_key, workflow_object_key,
  capture_completed_at, patch_refusal_reason,
  fingerprint, prior_failure_id, rollback_proposal, rollback_proposed_at,
  snapshot_artifact_key, snapshot_version_id, published_version_id,
  published_at, rolled_back_at, restored_version_id, verified_at,
  verified_execution_id, mttr_ms, created_at, updated_at`;

const PATCH_COLUMNS = `id, tenant_id, failure_id, diagnosis_id, status, risk_level,
  snapshot_artifact_key, snapshot_version_id, published_version_id,
  published_at, rolled_back_at, restored_version_id, verified_at,
  verified_execution_id, mttr_ms, patch, created_at, updated_at`;

const AUDIT_COLUMNS = `id, tenant_id, actor, action, payload, created_at`;

const PRIOR_STATE_COLUMNS = `
  (SELECT pf.status
   FROM failures pf
   WHERE pf.id = f.prior_failure_id AND pf.tenant_id = f.tenant_id) AS prior_failure_status,
  (SELECT pp.status
   FROM patches pp
   WHERE pp.id = CASE
     WHEN f.rollback_proposal->>'patch_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     THEN (f.rollback_proposal->>'patch_id')::uuid
   END
     AND pp.tenant_id = f.tenant_id) AS prior_patch_status`;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toNullableIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return toIso(value);
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function parseJson(value: unknown, fallback: unknown = null): unknown {
  if (typeof value !== "string") {
    return value === undefined ? fallback : value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fallback;
  }
}

function parseProposal(value: unknown): RollbackProposal | null {
  const parsed = parseJson(value, null);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  return parsed as RollbackProposal;
}

function parseTimeline(value: unknown): TimelineNode[] | null {
  let parsed: unknown = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;
  const nodes: TimelineNode[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    nodes.push({
      name: String(record.name ?? ""),
      type: String(record.type ?? "unknown"),
      status: String(record.status ?? "unknown"),
      items_in: Number.isFinite(Number(record.items_in))
        ? Number(record.items_in)
        : 0,
      items_out: Number.isFinite(Number(record.items_out))
        ? Number(record.items_out)
        : 0,
      error_message:
        typeof record.error_message === "string" ? record.error_message : null,
    });
  }
  return nodes;
}

function mapPriorFailureState(
  row: Record<string, unknown>,
): FailurePriorState | null {
  if (nullableString(row.prior_failure_id) === null) return null;
  const rawStatus = nullableString(row.prior_failure_status);
  return {
    status:
      rawStatus === null ? null : (normalizeStatus(rawStatus) ?? rawStatus),
    patchStatus: nullableString(row.prior_patch_status),
  };
}

function mapFailure(row: Record<string, unknown>): FailureRecord {
  const rawStatus = String(row.status ?? "new");
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    instanceId: nullableString(row.instance_id),
    workflowId: nullableString(row.workflow_id),
    executionId: nullableString(row.execution_id),
    status: normalizeStatus(rawStatus) ?? rawStatus,
    artifactKey: nullableString(row.artifact_key),
    payloadObjectKey: nullableString(row.payload_object_key),
    timeline: parseTimeline(row.timeline),
    timelineObjectKey: nullableString(row.timeline_object_key),
    executionObjectKey: nullableString(row.execution_object_key),
    workflowObjectKey: nullableString(row.workflow_object_key),
    errorMessage: nullableString(row.error_message),
    payload: parseJson(row.payload, {}),
    captureCompletedAt: toNullableIso(row.capture_completed_at),
    fingerprint: nullableString(row.fingerprint),
    priorFailureId: nullableString(row.prior_failure_id),
    rollbackProposal: parseProposal(row.rollback_proposal),
    priorFailureState: mapPriorFailureState(row),
    rollbackProposedAt: toNullableIso(row.rollback_proposed_at),
    patchRefusalReason: nullableString(row.patch_refusal_reason),
    snapshotArtifactKey: nullableString(row.snapshot_artifact_key),
    snapshotVersionId: nullableString(row.snapshot_version_id),
    publishedVersionId: nullableString(row.published_version_id),
    publishedAt: toNullableIso(row.published_at),
    rolledBackAt: toNullableIso(row.rolled_back_at),
    restoredVersionId: nullableString(row.restored_version_id),
    verifiedAt: toNullableIso(row.verified_at),
    verifiedExecutionId: nullableString(row.verified_execution_id),
    mttrMs: toNullableNumber(row.mttr_ms),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapPatch(row: Record<string, unknown>): FailurePatch {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    failureId: nullableString(row.failure_id),
    diagnosisId: nullableString(row.diagnosis_id),
    status: String(row.status ?? "proposed"),
    riskLevel: nullableString(row.risk_level),
    snapshotArtifactKey: nullableString(row.snapshot_artifact_key),
    snapshotVersionId: nullableString(row.snapshot_version_id),
    publishedVersionId: nullableString(row.published_version_id),
    publishedAt: toNullableIso(row.published_at),
    rolledBackAt: toNullableIso(row.rolled_back_at),
    restoredVersionId: nullableString(row.restored_version_id),
    verifiedAt: toNullableIso(row.verified_at),
    verifiedExecutionId: nullableString(row.verified_execution_id),
    mttrMs: toNullableNumber(row.mttr_ms),
    patch: parseJson(row.patch, {}),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapAuditEvent(row: Record<string, unknown>): FailureAuditEvent {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    actor: nullableString(row.actor),
    action: String(row.action ?? "unknown"),
    payload: parseJson(row.payload, {}),
    createdAt: toIso(row.created_at),
  };
}

async function loadDetail(
  client: TenantClient,
  failureId: string,
): Promise<FailureDetailData | null> {
  const failureResult = await client.query(
    `SELECT ${FAILURE_COLUMNS}, ${PRIOR_STATE_COLUMNS}
     FROM failures f
     WHERE f.id = $1
     LIMIT 1`,
    [failureId],
  );
  const failureRow = failureResult.rows[0];
  if (failureRow === undefined) return null;

  const diagnosisResult = await client.query(
    `SELECT ${DIAGNOSIS_COLUMNS}
     FROM diagnoses
     WHERE failure_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [failureId],
  );
  const patchesResult = await client.query(
    `SELECT ${PATCH_COLUMNS}
     FROM patches
     WHERE failure_id = $1
     ORDER BY created_at ASC, id ASC`,
    [failureId],
  );
  const replaysResult = await client.query(
    `SELECT ${REPLAY_COLUMNS}
     FROM replays
     WHERE failure_id = $1
     ORDER BY created_at ASC, id ASC`,
    [failureId],
  );
  const auditResult = await client.query(
    `SELECT ${AUDIT_COLUMNS}
     FROM audit_events
     WHERE payload->>'failure_id' = $1
     ORDER BY created_at DESC, id DESC`,
    [failureId],
  );
  const traces = await listLlmTracesForFailure(client, failureId);

  return {
    ...mapFailure(failureRow),
    diagnosis:
      diagnosisResult.rows[0] === undefined
        ? null
        : mapDiagnosis(diagnosisResult.rows[0]),
    patches: patchesResult.rows.map(mapPatch),
    replays: replaysResult.rows.map(mapReplayRow),
    auditEvents: auditResult.rows.map(mapAuditEvent),
    traces,
  };
}

function buildListWhere(filters: FailureListFilters): {
  sql: string;
  params: unknown[];
} | null {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const add = (template: string, value: unknown): void => {
    params.push(value);
    clauses.push(template.replace("?", `$${params.length}`));
  };
  if (filters.statuses !== null) {
    add("f.status = ANY(?::text[])", filters.statuses);
  }
  if (filters.instanceId !== null) {
    if (!isFailureId(filters.instanceId)) return null;
    add("f.instance_id = ?::uuid", filters.instanceId);
  }
  if (filters.workflowId !== null) add("f.workflow_id = ?", filters.workflowId);
  if (filters.from !== null) add("f.created_at >= ?::timestamptz", filters.from);
  if (filters.to !== null) add("f.created_at <= ?::timestamptz", filters.to);
  return {
    sql: clauses.length === 0 ? "" : `WHERE ${clauses.join(" AND ")}`,
    params,
  };
}

export function createFailuresRepository(
  pool: TenantPool,
): FailureRepository {
  return {
    async list(
      tenantId: string,
      filters: FailureListFilters,
    ): Promise<FailureListRow[]> {
      const where = buildListWhere(filters);
      if (where === null) return [];
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT ${FAILURE_COLUMNS
            .split(",")
            .map((column) => `f.${column.trim()}`)
            .join(", ")},
                  d.failure_class AS latest_diagnosis_class,
                  ${PRIOR_STATE_COLUMNS}
           FROM failures f
           LEFT JOIN LATERAL (
             SELECT failure_class
             FROM diagnoses
             WHERE failure_id = f.id
             ORDER BY created_at DESC, id DESC
             LIMIT 1
           ) d ON true
           ${where.sql}
           ORDER BY f.created_at DESC, f.id DESC`,
          where.params,
        );
        return result.rows.map((row) => ({
          ...mapFailure(row),
          latestDiagnosisClass: nullableString(row.latest_diagnosis_class),
        }));
      });
    },

    async findDetail(
      tenantId: string,
      failureId: string,
    ): Promise<FailureDetailData | null> {
      if (!isFailureId(failureId)) return null;
      return tenantScope(pool, tenantId).run((client) =>
        loadDetail(client, failureId),
      );
    },

    async applyStatusTransition(
      input: StatusTransitionInput,
    ): Promise<StatusTransitionResult> {
      if (!isFailureId(input.failureId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const existing = await client.query(
          `SELECT id, status
           FROM failures
           WHERE id = $1
           FOR UPDATE`,
          [input.failureId],
        );
        const current = existing.rows[0];
        if (current === undefined) return { status: "not_found" };
        const rawCurrent = String(current.status ?? "");
        const currentStatus = normalizeStatus(rawCurrent) ?? rawCurrent;
        const expected =
          normalizeStatus(input.expectedStatus) ?? input.expectedStatus;
        if (currentStatus !== expected) {
          return { status: "stale", currentStatus };
        }

        const updated = await client.query(
          `UPDATE failures
           SET status = $2, updated_at = now()
           WHERE id = $1
           RETURNING id`,
          [input.failureId, input.nextStatus],
        );
        if (updated.rows[0] === undefined) return { status: "not_found" };

        const recurrence = await prepareRecurrenceRefresh(client, {
          tenantId: input.tenantId,
          failureId: input.failureId,
        });
        await appendAuditEvent(client, {
          tenantId: input.tenantId,
          actor: "api",
          action: "status_transition",
          payload: {
            failure_id: input.failureId,
            from: currentStatus,
            to: input.nextStatus,
            stage: input.stage,
          },
        });
        if (recurrence !== null) {
          await emitRecurrenceAudits(client, input.tenantId, recurrence.audits);
        }

        const detail = await loadDetail(client, input.failureId);
        if (detail === null) return { status: "not_found" };
        return { status: "ok", failure: detail };
      });
    },
  };
}
