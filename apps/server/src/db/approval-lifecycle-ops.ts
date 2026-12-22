/**
 * Approval rollback/send-back/dismiss write operations (issue #101): locked
 * state updates across patches, failures, and approvals with matching audit
 * rows inside a tenant transaction.
 */
import type {
  ApprovalDismissedInput,
  ApprovalRecordOutcome,
  ApprovalRejectedInput,
  ApprovalRolledBackInput,
  ApprovalSentBackInput,
} from "../approvals/types.js";
import {
  lockFailure,
  lockPatch,
  okOrMissing,
  upsertApproval,
} from "./approval-publish-ops.js";
import { appendAuditEvent } from "./audit-repository.js";
import { loadApprovalContext } from "./patch-context-reader.js";
import {
  emitRecurrenceAudits,
  prepareRecurrenceRefresh,
} from "./recurrence-repository.js";
import type { TenantClient } from "./tenant-context.js";

const ROLLBACK_ELIGIBLE = new Set(["published", "verified"]);
const SEND_BACK_ELIGIBLE = new Set([
  "patch_ready",
  "awaiting_approval",
  "approved",
  "patched",
]);
const DISMISS_BLOCKED = new Set(["published", "verified", "rolled_back"]);
const REJECT_ELIGIBLE = new Set([
  "patch_ready",
  "awaiting_approval",
  "approved",
  "patched",
]);
// A sent-back patch is terminal; only an active failure returns to diagnosed so
// planning can produce a fresh replacement patch.
const FAILURE_SEND_BACK_RESET = new Set([
  "patched",
  "patching",
  "awaiting_approval",
]);

export async function markRolledBackOp(
  client: TenantClient,
  input: ApprovalRolledBackInput,
): Promise<ApprovalRecordOutcome> {
  const patch = await lockPatch(client, input.patchId);
  if (patch === null) return { status: "not_found" };
  if (!ROLLBACK_ELIGIBLE.has(patch.status)) {
    return { status: "invalid_status", currentStatus: patch.status };
  }
  await client.query(
    `UPDATE patches
        SET status = 'rolled_back',
            rolled_back_at = $2::timestamptz,
            restored_version_id = $3,
            published_version_id = $4,
            verified_at = NULL,
            verified_execution_id = NULL,
            mttr_ms = NULL,
            updated_at = now()
      WHERE id = $1`,
    [
      input.patchId,
      input.rolledBackAt,
      input.restoredVersionId,
      input.publishedVersionId,
    ],
  );
  if (patch.failureId !== null) {
    await client.query(
      `UPDATE failures
          SET status = 'rolled_back',
              rolled_back_at = $2::timestamptz,
              restored_version_id = $3,
              published_version_id = $4,
              verified_at = NULL,
              verified_execution_id = NULL,
              mttr_ms = NULL,
              updated_at = now()
        WHERE id = $1`,
      [
        patch.failureId,
        input.rolledBackAt,
        input.restoredVersionId,
        input.publishedVersionId,
      ],
    );
  }
  const approvalId = await upsertApproval(client, {
    tenantId: input.tenantId,
    patchId: input.patchId,
    failureId: patch.failureId,
    status: "rolled_back",
    actor: input.actor,
    decidedAt: input.rolledBackAt,
  });
  await client.query(
    `UPDATE approvals
        SET rolled_back_at = $2::timestamptz,
            published_version_id = $3,
            verified_at = NULL,
            mttr_ms = NULL
      WHERE id = $1`,
    [approvalId, input.rolledBackAt, input.publishedVersionId],
  );
  const recurrence = await prepareRecurrenceRefresh(client, {
    tenantId: input.tenantId,
    failureId: patch.failureId,
  });
  await appendAuditEvent(client, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "rollback",
    payload: {
      failure_id: patch.failureId,
      patch_id: input.patchId,
      action: "rollback",
      from: patch.status,
      to: "rolled_back",
      stage: "revert",
      restored_version_id: input.restoredVersionId,
      published_version_id: input.publishedVersionId,
      snapshot_version_id: input.snapshotVersionId,
      publication_status: input.publicationStatus,
      actor: input.actor,
    },
  });
  if (recurrence !== null) {
    await emitRecurrenceAudits(client, input.tenantId, recurrence.audits);
  }
  return okOrMissing(await loadApprovalContext(client, input.patchId));
}

export async function markSentBackOp(
  client: TenantClient,
  input: ApprovalSentBackInput,
): Promise<ApprovalRecordOutcome> {
  const patch = await lockPatch(client, input.patchId);
  if (patch === null) return { status: "not_found" };
  if (patch.status === "sent_back") {
    return okOrMissing(await loadApprovalContext(client, input.patchId));
  }
  if (!SEND_BACK_ELIGIBLE.has(patch.status)) {
    return { status: "invalid_status", currentStatus: patch.status };
  }
  const failureBefore = await lockFailure(client, patch.failureId);
  let failureAfter = failureBefore;
  if (
    failureBefore !== null &&
    FAILURE_SEND_BACK_RESET.has(failureBefore)
  ) {
    failureAfter = "diagnosed";
    await client.query(
      `UPDATE failures SET status = 'diagnosed', updated_at = now() WHERE id = $1`,
      [patch.failureId],
    );
  }
  await client.query(
    `UPDATE patches SET status = 'sent_back', updated_at = now() WHERE id = $1`,
    [input.patchId],
  );
  await upsertApproval(client, {
    tenantId: input.tenantId,
    patchId: input.patchId,
    failureId: patch.failureId,
    status: "sent_back",
    actor: input.actor,
    decidedAt: new Date().toISOString(),
  });
  const recurrence = await prepareRecurrenceRefresh(client, {
    tenantId: input.tenantId,
    failureId: patch.failureId,
  });
  await appendAuditEvent(client, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: "approval_sent_back",
    payload: {
      failure_id: patch.failureId,
      patch_id: input.patchId,
      action: "send_back",
      event: "approval_sent_back",
      from: patch.status,
      to: "sent_back",
      failure_from: failureBefore,
      failure_to: failureAfter,
      stage: "approval",
      message: input.message ?? null,
      reason: input.reason ?? null,
      actor: input.actor,
    },
  });
  if (recurrence !== null) {
    await emitRecurrenceAudits(client, input.tenantId, recurrence.audits);
  }
  return okOrMissing(await loadApprovalContext(client, input.patchId));
}

interface ClosedStateInput {
  tenantId: string;
  patchId: string;
  actor: string;
  reason?: string | null;
  message?: string | null;
}

interface ClosedStateConfig {
  target: "dismissed" | "rejected";
  isAllowed: (status: string) => boolean;
  auditAction: string;
  auditEvent: string;
  eventAction: "dismiss" | "reject";
  stage: string;
  includeMessage: boolean;
}

async function markClosedStateOp(
  client: TenantClient,
  input: ClosedStateInput,
  config: ClosedStateConfig,
): Promise<ApprovalRecordOutcome> {
  const patch = await lockPatch(client, input.patchId);
  if (patch === null) return { status: "not_found" };
  const failureBefore = await lockFailure(client, patch.failureId);
  if (patch.status === config.target) {
    return okOrMissing(await loadApprovalContext(client, input.patchId));
  }
  if (!config.isAllowed(patch.status)) {
    return { status: "invalid_status", currentStatus: patch.status };
  }
  await client.query(
    `UPDATE patches SET status = $2, updated_at = now() WHERE id = $1`,
    [input.patchId, config.target],
  );
  if (patch.failureId !== null) {
    await client.query(
      `UPDATE failures SET status = $2, updated_at = now() WHERE id = $1`,
      [patch.failureId, config.target],
    );
  }
  await upsertApproval(client, {
    tenantId: input.tenantId,
    patchId: input.patchId,
    failureId: patch.failureId,
    status: config.target,
    actor: input.actor,
    decidedAt: new Date().toISOString(),
  });
  const recurrence = await prepareRecurrenceRefresh(client, {
    tenantId: input.tenantId,
    failureId: patch.failureId,
  });
  const payload: Record<string, unknown> = {
    failure_id: patch.failureId,
    patch_id: input.patchId,
    action: config.eventAction,
    event: config.auditEvent,
    from: failureBefore ?? patch.status,
    to: config.target,
    stage: config.stage,
    reason: input.reason ?? null,
    actor: input.actor,
  };
  if (config.includeMessage) payload.message = input.message ?? null;
  await appendAuditEvent(client, {
    tenantId: input.tenantId,
    actor: input.actor,
    action: config.auditAction,
    payload,
  });
  if (recurrence !== null) {
    await emitRecurrenceAudits(client, input.tenantId, recurrence.audits);
  }
  return okOrMissing(await loadApprovalContext(client, input.patchId));
}

export async function markDismissedOp(
  client: TenantClient,
  input: ApprovalDismissedInput,
): Promise<ApprovalRecordOutcome> {
  return markClosedStateOp(client, input, {
    target: "dismissed",
    isAllowed: (status) => !DISMISS_BLOCKED.has(status),
    auditAction: "status_transition",
    auditEvent: "approval_dismissed",
    eventAction: "dismiss",
    stage: "api",
    includeMessage: false,
  });
}

export async function markRejectedOp(
  client: TenantClient,
  input: ApprovalRejectedInput,
): Promise<ApprovalRecordOutcome> {
  return markClosedStateOp(client, input, {
    target: "rejected",
    isAllowed: (status) => REJECT_ELIGIBLE.has(status),
    auditAction: "reject",
    auditEvent: "approval_rejected",
    eventAction: "reject",
    stage: "approval",
    includeMessage: true,
  });
}
