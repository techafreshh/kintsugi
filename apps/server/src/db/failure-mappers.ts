/**
 * Failure persistence mapping (issue #500): SELECT column lists and
 * snake_case row -> domain mapping for failure, patch, and audit rows shared
 * by the tenant-scoped failure repository.
 */
import type { TimelineNode } from "../pipeline/timeline.js";
import {
  normalizeStatus,
  type FailureAuditEvent,
  type FailurePatch,
  type FailurePriorState,
  type FailureRecord,
  type RollbackProposal,
} from "../failures/index.js";

export const FAILURE_COLUMNS = `id, tenant_id, instance_id, workflow_id, execution_id,
  status, payload, error_message, artifact_key, payload_object_key, timeline,
  timeline_object_key, execution_object_key, workflow_object_key,
  capture_completed_at, patch_refusal_reason,
  fingerprint, prior_failure_id, rollback_proposal, rollback_proposed_at,
  snapshot_artifact_key, snapshot_version_id, published_version_id,
  published_at, rolled_back_at, restored_version_id, verified_at,
  verified_execution_id, mttr_ms, created_at, updated_at`;

export const PATCH_COLUMNS = `id, tenant_id, failure_id, diagnosis_id, status, risk_level,
  snapshot_artifact_key, snapshot_version_id, published_version_id,
  published_at, rolled_back_at, restored_version_id, verified_at,
  verified_execution_id, mttr_ms, patch, created_at, updated_at`;

export const AUDIT_COLUMNS = `id, tenant_id, actor, action, payload, created_at`;

export const FAILURE_INSTANCE_LABEL_COLUMN = `(SELECT i.name
  FROM instances i
  WHERE i.id = f.instance_id AND i.tenant_id = f.tenant_id) AS instance_label`;

export function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function nullableLabel(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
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

export function mapFailure(row: Record<string, unknown>): FailureRecord {
  const rawStatus = String(row.status ?? "new");
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    instanceId: nullableString(row.instance_id),
    instanceLabel: nullableLabel(row.instance_label),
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

export function mapPatch(row: Record<string, unknown>): FailurePatch {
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

export function mapAuditEvent(row: Record<string, unknown>): FailureAuditEvent {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    actor: nullableString(row.actor),
    action: String(row.action ?? "unknown"),
    payload: parseJson(row.payload, {}),
    createdAt: toIso(row.created_at),
  };
}
