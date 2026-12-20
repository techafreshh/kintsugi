/**
 * Shared patch/approval/verification context SQL and row mapping (issue
 * #101): one tenant-scoped projection joining patches, failures, the latest
 * approval row, and the latest replay summary. Repositories own writes.
 */
import type { ApprovalPatchContext, ApprovalReplaySummary } from "../approvals/types.js";
import type { VerifyProdContext } from "../verify-prod/types.js";

type UnknownRecord = Record<string, unknown>;

export const PATCH_CONTEXT_SELECT = `
SELECT p.id AS patch_id, p.tenant_id, p.failure_id, p.status AS patch_status,
       p.patch, p.risk_level,
       p.snapshot_artifact_key, p.snapshot_version_id,
       p.published_version_id, p.published_at, p.rolled_back_at,
       p.restored_version_id, p.verified_at, p.verified_execution_id,
       p.mttr_ms, p.created_at AS patch_created_at,
       p.updated_at AS patch_updated_at,
       f.status AS failure_status, f.payload AS failure_payload,
       f.instance_id, f.workflow_id, f.execution_id AS failure_execution_id,
       f.payload_object_key, f.execution_object_key, f.workflow_object_key,
       f.created_at AS failure_created_at,
       a.id AS approval_id, a.status AS approval_status,
       a.decided_by AS approval_decided_by, a.decided_at AS approval_decided_at,
       r.id AS replay_id, r.status AS replay_status,
       r.outcome AS replay_outcome, r.created_at AS replay_created_at
  FROM patches p
  LEFT JOIN failures f ON f.id = p.failure_id
  LEFT JOIN LATERAL (
    SELECT id, status, decided_by, decided_at
      FROM approvals
     WHERE patch_id = p.id
        OR (patch_id IS NULL AND p.failure_id IS NOT NULL
            AND failure_id = p.failure_id)
     ORDER BY CASE WHEN patch_id = p.id THEN 0 ELSE 1 END,
              created_at DESC, id DESC
     LIMIT 1
  ) a ON true
  LEFT JOIN LATERAL (
    SELECT id, status, outcome, created_at
      FROM replays
     WHERE patch_id = p.id
     ORDER BY created_at DESC, id DESC
     LIMIT 1
  ) r ON true`;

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
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  const text = String(value).trim();
  if (text === "") return null;
  const parsed = new Date(text);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : text;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.round(numeric)) : null;
}

function parseJson(value: unknown, fallback: unknown = {}): unknown {
  if (typeof value !== "string") {
    return value === undefined || value === null ? fallback : value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fallback;
  }
}

function canonicalStatus(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function mapReplaySummary(row: UnknownRecord): ApprovalReplaySummary | null {
  const id = nullableString(row.replay_id);
  if (id === null) return null;
  const rawOutcome = nullableString(row.replay_outcome);
  const outcome =
    rawOutcome === null ? null : canonicalStatus(rawOutcome);
  return {
    id,
    status: String(row.replay_status ?? "queued"),
    outcome,
    createdAt:
      row.replay_created_at === null || row.replay_created_at === undefined
        ? ""
        : toIso(row.replay_created_at),
  };
}

export function mapApprovalContextRow(
  row: UnknownRecord,
): ApprovalPatchContext {
  return {
    id: String(row.patch_id),
    tenantId: String(row.tenant_id),
    failureId: nullableString(row.failure_id),
    instanceId: nullableString(row.instance_id),
    workflowId: nullableString(row.workflow_id),
    status: canonicalStatus(row.patch_status),
    failureStatus:
      row.failure_status === null || row.failure_status === undefined
        ? null
        : canonicalStatus(row.failure_status),
    patch: parseJson(row.patch, {}),
    riskLevel: nullableString(row.risk_level),
    failurePayload: parseJson(row.failure_payload, {}),
    payloadObjectKey: nullableString(row.payload_object_key),
    executionObjectKey: nullableString(row.execution_object_key),
    workflowObjectKey: nullableString(row.workflow_object_key),
    approvalId: nullableString(row.approval_id),
    approvalStatus: nullableString(row.approval_status),
    decidedBy: nullableString(row.approval_decided_by),
    decidedAt: toNullableIso(row.approval_decided_at),
    latestReplay: mapReplaySummary(row),
    snapshotArtifactKey: nullableString(row.snapshot_artifact_key),
    snapshotVersionId: nullableString(row.snapshot_version_id),
    publishedVersionId: nullableString(row.published_version_id),
    publishedAt: toNullableIso(row.published_at),
    rolledBackAt: toNullableIso(row.rolled_back_at),
    restoredVersionId: nullableString(row.restored_version_id),
    verifiedAt: toNullableIso(row.verified_at),
    verifiedExecutionId: nullableString(row.verified_execution_id),
    mttrMs: toNullableNumber(row.mttr_ms),
    createdAt: toIso(row.patch_created_at),
    updatedAt: toIso(row.patch_updated_at),
  };
}

export function mapVerifyContextRow(row: UnknownRecord): VerifyProdContext {
  return {
    id: String(row.patch_id),
    tenantId: String(row.tenant_id),
    failureId: nullableString(row.failure_id),
    instanceId: nullableString(row.instance_id),
    workflowId: nullableString(row.workflow_id),
    status: canonicalStatus(row.patch_status),
    failureStatus:
      row.failure_status === null || row.failure_status === undefined
        ? null
        : canonicalStatus(row.failure_status),
    patch: parseJson(row.patch, {}),
    failurePayload: parseJson(row.failure_payload, {}),
    payloadObjectKey: nullableString(row.payload_object_key),
    executionObjectKey: nullableString(row.execution_object_key),
    workflowObjectKey: nullableString(row.workflow_object_key),
    snapshotArtifactKey: nullableString(row.snapshot_artifact_key),
    snapshotVersionId: nullableString(row.snapshot_version_id),
    publishedVersionId: nullableString(row.published_version_id),
    publishedAt: toNullableIso(row.published_at),
    rolledBackAt: toNullableIso(row.rolled_back_at),
    restoredVersionId: nullableString(row.restored_version_id),
    verifiedAt: toNullableIso(row.verified_at),
    verifiedExecutionId: nullableString(row.verified_execution_id),
    mttrMs: toNullableNumber(row.mttr_ms),
    failureExecutionId: nullableString(row.failure_execution_id),
    failureCreatedAt: toNullableIso(row.failure_created_at),
    createdAt: toIso(row.patch_created_at),
    updatedAt: toIso(row.patch_updated_at),
  };
}

export { canonicalStatus, nullableString, toNullableIso };
