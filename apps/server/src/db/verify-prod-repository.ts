/**
 * Post-publish verification persistence (issue #101): tenant-scoped context
 * reads, latest-patch-by-failure lookup, and guarded published -> verified
 * updates of patch, failure, and approval status with MTTR, verified execution
 * id, and one audit row. All SQL under `tenantScope` (RLS).
 */
import type {
  VerifyProdContext,
  VerifyProdRepository,
  VerifyRecordOutcome,
  VerifyVerifiedInput,
} from "../verify-prod/types.js";
import { appendAuditEvent } from "./audit-repository.js";
import {
  canonicalStatus,
  mapVerifyContextRow,
  PATCH_CONTEXT_SELECT,
} from "./patch-publish-mappers.js";
import { loadVerifyContext } from "./patch-context-reader.js";
import {
  emitRecurrenceAudits,
  prepareRecurrenceRefresh,
} from "./recurrence-repository.js";
import type { TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function okOrMissing(
  context: VerifyProdContext | null,
): VerifyRecordOutcome {
  return context === null
    ? { status: "not_found" }
    : { status: "ok", context };
}

export function createVerifyProdRepository(
  pool: TenantPool,
): VerifyProdRepository {
  return {
    async findContext(
      tenantId: string,
      patchId: string,
    ): Promise<VerifyProdContext | null> {
      if (!UUID_PATTERN.test(patchId)) return null;
      return tenantScope(pool, tenantId).run((client) =>
        loadVerifyContext(client, patchId),
      );
    },

    async findContextByApprovalId(
      tenantId: string,
      approvalId: string,
    ): Promise<VerifyProdContext | null> {
      if (!UUID_PATTERN.test(approvalId)) return null;
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `${PATCH_CONTEXT_SELECT}
            WHERE a.id = $1
            LIMIT 1`,
          [approvalId],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapVerifyContextRow(row);
      });
    },

    async findLatestForFailure(
      tenantId: string,
      failureId: string,
    ): Promise<VerifyProdContext | null> {
      if (!UUID_PATTERN.test(failureId)) return null;
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `${PATCH_CONTEXT_SELECT}
            WHERE p.failure_id = $1
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT 1`,
          [failureId],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapVerifyContextRow(row);
      });
    },

    async markVerified(
      input: VerifyVerifiedInput,
    ): Promise<VerifyRecordOutcome> {
      if (!UUID_PATTERN.test(input.patchId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const patchResult = await client.query(
          `SELECT id, failure_id, status FROM patches WHERE id = $1 FOR UPDATE`,
          [input.patchId],
        );
        const patch = patchResult.rows[0];
        if (patch === undefined) return { status: "not_found" };
        const currentStatus = canonicalStatus(patch.status);
        if (currentStatus === "verified") {
          return okOrMissing(await loadVerifyContext(client, input.patchId));
        }
        if (currentStatus !== "published") {
          return { status: "invalid_status", currentStatus };
        }
        const failureId =
          patch.failure_id === null || patch.failure_id === undefined
            ? null
            : String(patch.failure_id);
        let failureStatus: string | null = null;
        if (failureId !== null) {
          const failureResult = await client.query(
            `SELECT status FROM failures WHERE id = $1 FOR UPDATE`,
            [failureId],
          );
          const failure = failureResult.rows[0];
          if (failure !== undefined) {
            failureStatus = canonicalStatus(failure.status);
          }
        }
        const mttrSeconds = Math.round(input.mttrMs / 1000);
        await client.query(
          `UPDATE patches
              SET status = 'verified',
                  verified_at = $2::timestamptz,
                  verified_execution_id = $3,
                  mttr_ms = $4,
                  updated_at = now()
            WHERE id = $1`,
          [
            input.patchId,
            input.verifiedAt,
            input.verifiedExecutionId,
            input.mttrMs,
          ],
        );
        if (failureId !== null) {
          await client.query(
            `UPDATE failures
                SET status = 'verified',
                    verified_at = $2::timestamptz,
                    verified_execution_id = $3,
                    mttr_ms = $4,
                    updated_at = now()
              WHERE id = $1`,
            [
              failureId,
              input.verifiedAt,
              input.verifiedExecutionId,
              input.mttrMs,
            ],
          );
        }
        await client.query(
          `UPDATE approvals
              SET status = 'verified',
                  verified_at = $2::timestamptz,
                  mttr_ms = $3
            WHERE patch_id = $1
               OR (patch_id IS NULL AND $4::uuid IS NOT NULL
                   AND failure_id = $4::uuid)`,
          [input.patchId, input.verifiedAt, input.mttrMs, failureId],
        );
        const recurrence = await prepareRecurrenceRefresh(client, {
          tenantId: input.tenantId,
          failureId,
        });
        await appendAuditEvent(client, {
          tenantId: input.tenantId,
          actor: input.actor ?? "verify-prod",
          action: "status_transition",
          payload: {
            failure_id: failureId,
            patch_id: input.patchId,
            action: "verify",
            event: "post_publish_verified",
            from: failureStatus ?? currentStatus,
            to: "verified",
            stage: "verify",
            verified_execution_id: input.verifiedExecutionId,
            execution_id: input.verifiedExecutionId,
            verified_at: input.verifiedAt,
            mttr_ms: input.mttrMs,
            mttr_seconds: mttrSeconds,
            actor: input.actor ?? "verify-prod",
          },
        });
        if (recurrence !== null) {
          await emitRecurrenceAudits(client, input.tenantId, recurrence.audits);
        }
        return okOrMissing(await loadVerifyContext(client, input.patchId));
      });
    },
  };
}
