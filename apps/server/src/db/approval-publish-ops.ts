/**
 * Approval snapshot/publish write operations (issue #101): locked patch
 * helpers, approval-row upsert, pre-publish snapshot audit, publish conflict/
 * failure audits, and published status persistence inside a tenant client.
 */
import type {
  ApprovalPatchContext,
  ApprovalPublishedInput,
  ApprovalPublishConflictInput,
  ApprovalPublishFailureInput,
  ApprovalRecordOutcome,
  ApprovalSnapshotInput,
} from "../approvals/types.js";
import {
  canonicalStatus,
  nullableString,
} from "./patch-publish-mappers.js";
import { loadApprovalContext } from "./patch-context-reader.js";
import type { TenantClient } from "./tenant-context.js";

export const SNAPSHOT_ELIGIBLE = new Set([
  "patch_ready",
  "awaiting_approval",
  "approved",
  "patched",
  "sent_back",
]);
export const PUBLISH_ELIGIBLE = new Set([
  "patch_ready",
  "awaiting_approval",
  "approved",
  "patched",
  "sent_back",
]);
const PUBLISH_BLOCKED_FAILURE = new Set([
  "dismissed",
  "rejected",
  "rolled_back",
]);

export interface LockedPatch {
  id: string;
  failureId: string | null;
  status: string;
}

export async function lockPatch(
  client: TenantClient,
  patchId: string,
): Promise<LockedPatch | null> {
  const result = await client.query(
    `SELECT id, failure_id, status FROM patches WHERE id = $1 FOR UPDATE`,
    [patchId],
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  return {
    id: String(row.id),
    failureId: nullableString(row.failure_id),
    status: canonicalStatus(row.status),
  };
}

export async function lockFailure(
  client: TenantClient,
  failureId: string | null,
): Promise<string | null> {
  if (failureId === null) return null;
  const result = await client.query(
    `SELECT status FROM failures WHERE id = $1 FOR UPDATE`,
    [failureId],
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  return canonicalStatus(row.status);
}

async function findApprovalRow(
  client: TenantClient,
  patchId: string,
  failureId: string | null,
): Promise<{ id: string; status: string } | null> {
  const result = await client.query(
    `SELECT id, status
       FROM approvals
      WHERE patch_id = $1
         OR (patch_id IS NULL AND $2::uuid IS NOT NULL AND failure_id = $2::uuid)
      ORDER BY CASE WHEN patch_id = $1 THEN 0 ELSE 1 END,
               created_at DESC, id DESC
      LIMIT 1
      FOR UPDATE`,
    [patchId, failureId],
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  return { id: String(row.id), status: String(row.status ?? "pending") };
}

export async function upsertApproval(
  client: TenantClient,
  input: {
    tenantId: string;
    patchId: string;
    failureId: string | null;
    status: string;
    actor: string | null;
    decidedAt: string | null;
    resetDecided?: boolean;
  },
): Promise<string> {
  const existing = await findApprovalRow(client, input.patchId, input.failureId);
  if (existing !== null) {
    if (input.resetDecided === true) {
      await client.query(
        `UPDATE approvals
            SET status = $2, decided_by = NULL, decided_at = NULL
          WHERE id = $1`,
        [existing.id, input.status],
      );
    } else {
      await client.query(
        `UPDATE approvals
            SET status = $2, decided_by = $3, decided_at = $4::timestamptz
          WHERE id = $1`,
        [existing.id, input.status, input.actor, input.decidedAt],
      );
    }
    return existing.id;
  }
  const inserted = await client.query(
    `INSERT INTO approvals (
       tenant_id, failure_id, patch_id, status, decided_by, decided_at
     ) VALUES ($1, $2, $3, $4, $5, $6::timestamptz)
     RETURNING id`,
    [
      input.tenantId,
      input.failureId,
      input.patchId,
      input.status,
      input.resetDecided === true ? null : input.actor,
      input.resetDecided === true ? null : input.decidedAt,
    ],
  );
  const row = inserted.rows[0];
  if (row === undefined) throw new Error("approval insert returned no row");
  return String(row.id);
}

export async function insertAudit(
  client: TenantClient,
  input: {
    tenantId: string;
    actor: string;
    action: string;
    payload: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (tenant_id, actor, action, payload)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [
      input.tenantId,
      input.actor,
      input.action,
      JSON.stringify(input.payload),
    ],
  );
}

export function okOrMissing(
  context: ApprovalPatchContext | null,
): ApprovalRecordOutcome {
  return context === null
    ? { status: "not_found" }
    : { status: "ok", context };
}

export async function recordSnapshotOp(
  client: TenantClient,
  input: ApprovalSnapshotInput,
): Promise<ApprovalRecordOutcome> {
  const patch = await lockPatch(client, input.patchId);
  if (patch === null) return { status: "not_found" };
  if (!SNAPSHOT_ELIGIBLE.has(patch.status)) {
    return { status: "invalid_status", currentStatus: patch.status };
  }
  await client.query(
    `UPDATE patches
        SET snapshot_artifact_key = $2,
            snapshot_version_id = $3,
            updated_at = now()
      WHERE id = $1`,
    [input.patchId, input.snapshotArtifactKey, input.snapshotVersionId],
  );
  if (patch.failureId !== null) {
    await client.query(
      `UPDATE failures
          SET snapshot_artifact_key = $2,
              snapshot_version_id = $3,
              updated_at = now()
        WHERE id = $1`,
      [patch.failureId, input.snapshotArtifactKey, input.snapshotVersionId],
    );
  }
  const approvalId = await upsertApproval(client, {
    tenantId: input.tenantId,
    patchId: input.patchId,
    failureId: patch.failureId ?? input.failureId,
    status: "pending",
    actor: null,
    decidedAt: null,
    resetDecided: true,
  });
  await client.query(
    `UPDATE approvals
        SET snapshot_artifact_key = $2,
            snapshot_version_id = $3
      WHERE id = $1`,
    [approvalId, input.snapshotArtifactKey, input.snapshotVersionId],
  );
  await insertAudit(client, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "approval_approved",
    payload: {
      failure_id: patch.failureId ?? input.failureId,
      patch_id: input.patchId,
      approval_id: approvalId,
      action: "approve",
      event: "approval_approved",
      stage: "approval",
      snapshot_artifact_key: input.snapshotArtifactKey,
      snapshot_version_id: input.snapshotVersionId,
      workflow_id: input.workflowId,
      instance_id: input.instanceId,
      actor: input.actor,
    },
  });
  return okOrMissing(await loadApprovalContext(client, input.patchId));
}

export async function recordPublishConflictOp(
  client: TenantClient,
  input: ApprovalPublishConflictInput,
): Promise<void> {
  await insertAudit(client, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "publish_conflict",
    payload: {
      failure_id: input.failureId,
      patch_id: input.patchId,
      action: "approve",
      event: "publish_conflict",
      stage: "approval",
      status: 409,
      message: input.message,
      reason: input.reason,
      detail: input.detail,
      operation: input.operation,
      snapshot_artifact_key: input.snapshotArtifactKey,
      snapshot_version_id: input.snapshotVersionId,
      actor: input.actor,
    },
  });
}

export async function recordPublishFailureOp(
  client: TenantClient,
  input: ApprovalPublishFailureInput,
): Promise<void> {
  await insertAudit(client, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "publish_failed",
    payload: {
      failure_id: input.failureId,
      patch_id: input.patchId,
      action: "approve",
      event: "publish_failed",
      stage: "approval",
      message: input.message,
      operation: input.operation,
      snapshot_artifact_key: input.snapshotArtifactKey,
      snapshot_version_id: input.snapshotVersionId,
      actor: input.actor,
    },
  });
}

export async function markPublishedOp(
  client: TenantClient,
  input: ApprovalPublishedInput,
): Promise<ApprovalRecordOutcome> {
  const patch = await lockPatch(client, input.patchId);
  if (patch === null) return { status: "not_found" };
  if (patch.status === "published" || patch.status === "verified") {
    return okOrMissing(await loadApprovalContext(client, input.patchId));
  }
  if (!PUBLISH_ELIGIBLE.has(patch.status)) {
    return { status: "invalid_status", currentStatus: patch.status };
  }
  const failureBefore = await lockFailure(client, patch.failureId);
  if (
    failureBefore !== null &&
    PUBLISH_BLOCKED_FAILURE.has(failureBefore)
  ) {
    return { status: "invalid_status", currentStatus: failureBefore };
  }
  await client.query(
    `UPDATE patches
        SET status = 'published',
            published_version_id = $2,
            published_at = $3::timestamptz,
            updated_at = now()
      WHERE id = $1`,
    [input.patchId, input.publishedVersionId, input.publishedAt],
  );
  if (patch.failureId !== null) {
    await client.query(
      `UPDATE failures
          SET status = 'published',
              published_version_id = $2,
              published_at = $3::timestamptz,
              updated_at = now()
        WHERE id = $1`,
      [patch.failureId, input.publishedVersionId, input.publishedAt],
    );
  }
  const approvalId = await upsertApproval(client, {
    tenantId: input.tenantId,
    patchId: input.patchId,
    failureId: patch.failureId,
    status: "published",
    actor: input.actor,
    decidedAt: input.publishedAt,
  });
  await client.query(
    `UPDATE approvals
        SET published_version_id = $2,
            published_at = $3::timestamptz,
            snapshot_version_id = COALESCE($4, snapshot_version_id)
      WHERE id = $1`,
    [
      approvalId,
      input.publishedVersionId,
      input.publishedAt,
      input.snapshotVersionId,
    ],
  );
  await insertAudit(client, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "status_transition",
    payload: {
      failure_id: patch.failureId,
      patch_id: input.patchId,
      action: "approve",
      from: failureBefore ?? patch.status,
      to: "published",
      stage: "approval",
      published_version_id: input.publishedVersionId,
      publication_status: input.publicationStatus,
      snapshot_version_id: input.snapshotVersionId,
      actor: input.actor,
    },
  });
  return okOrMissing(await loadApprovalContext(client, input.patchId));
}
