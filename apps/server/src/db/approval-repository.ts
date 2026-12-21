/**
 * Approval/publish repository (issue #101): tenant-scoped reads and
 * transaction wrappers delegating snapshot/publish/lifecycle writes to the
 * focused operation modules. All SQL runs under `tenantScope` (RLS).
 */
import type {
  ApprovalDismissedInput,
  ApprovalPatchContext,
  ApprovalPublishedInput,
  ApprovalPublishConflictInput,
  ApprovalPublishFailureInput,
  ApprovalRecordOutcome,
  ApprovalRejectedInput,
  ApprovalRepository,
  ApprovalRolledBackInput,
  ApprovalSentBackInput,
  ApprovalSnapshotInput,
} from "../approvals/types.js";
import {
  markDismissedOp,
  markRejectedOp,
  markRolledBackOp,
  markSentBackOp,
} from "./approval-lifecycle-ops.js";
import {
  markPublishedOp,
  recordPublishConflictOp,
  recordPublishFailureOp,
  recordSnapshotOp,
} from "./approval-publish-ops.js";
import {
  loadApprovalContext,
  loadApprovalContextByApprovalId,
} from "./patch-context-reader.js";
import { mapApprovalContextRow, PATCH_CONTEXT_SELECT } from "./patch-publish-mappers.js";
import type { TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createApprovalRepository(
  pool: TenantPool,
): ApprovalRepository {
  return {
    async findPatchContext(
      tenantId: string,
      patchId: string,
    ): Promise<ApprovalPatchContext | null> {
      if (!UUID_PATTERN.test(patchId)) return null;
      return tenantScope(pool, tenantId).run((client) =>
        loadApprovalContext(client, patchId),
      );
    },

    async findByApprovalId(
      tenantId: string,
      approvalId: string,
    ): Promise<ApprovalPatchContext | null> {
      if (!UUID_PATTERN.test(approvalId)) return null;
      return tenantScope(pool, tenantId).run((client) =>
        loadApprovalContextByApprovalId(client, approvalId),
      );
    },

    async listQueue(tenantId: string): Promise<ApprovalPatchContext[]> {
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `${PATCH_CONTEXT_SELECT}
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT 100`,
        );
        return result.rows.map(mapApprovalContextRow);
      });
    },

    async recordSnapshot(
      input: ApprovalSnapshotInput,
    ): Promise<ApprovalRecordOutcome> {
      if (!UUID_PATTERN.test(input.patchId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run((client) =>
        recordSnapshotOp(client, input),
      );
    },

    async recordPublishConflict(
      input: ApprovalPublishConflictInput,
    ): Promise<void> {
      await tenantScope(pool, input.tenantId).run((client) =>
        recordPublishConflictOp(client, input),
      );
    },

    async recordPublishFailure(
      input: ApprovalPublishFailureInput,
    ): Promise<void> {
      await tenantScope(pool, input.tenantId).run((client) =>
        recordPublishFailureOp(client, input),
      );
    },

    async markPublished(
      input: ApprovalPublishedInput,
    ): Promise<ApprovalRecordOutcome> {
      if (!UUID_PATTERN.test(input.patchId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run((client) =>
        markPublishedOp(client, input),
      );
    },

    async markRolledBack(
      input: ApprovalRolledBackInput,
    ): Promise<ApprovalRecordOutcome> {
      if (!UUID_PATTERN.test(input.patchId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run((client) =>
        markRolledBackOp(client, input),
      );
    },

    async markSentBack(
      input: ApprovalSentBackInput,
    ): Promise<ApprovalRecordOutcome> {
      if (!UUID_PATTERN.test(input.patchId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run((client) =>
        markSentBackOp(client, input),
      );
    },

    async markDismissed(
      input: ApprovalDismissedInput,
    ): Promise<ApprovalRecordOutcome> {
      if (!UUID_PATTERN.test(input.patchId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run((client) =>
        markDismissedOp(client, input),
      );
    },

    async markRejected(
      input: ApprovalRejectedInput,
    ): Promise<ApprovalRecordOutcome> {
      if (!UUID_PATTERN.test(input.patchId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run((client) =>
        markRejectedOp(client, input),
      );
    },
  };
}
