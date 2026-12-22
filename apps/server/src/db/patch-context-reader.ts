/**
 * Shared tenant-scoped context readers (issue #101): loads the full
 * patch/approval/replay projection for approval reads and the narrow scalar
 * verification projection (no diagnosis/replay JSON) for verify-prod reads.
 */
import type { ApprovalPatchContext } from "../approvals/types.js";
import type { VerifyProdContext } from "../verify-prod/types.js";
import {
  mapApprovalContextRow,
  mapVerifyContextRow,
  nullableString,
  PATCH_CONTEXT_SELECT,
  VERIFY_CONTEXT_SELECT,
} from "./patch-publish-mappers.js";
import type { TenantClient } from "./tenant-context.js";

export async function loadApprovalContext(
  client: TenantClient,
  patchId: string,
): Promise<ApprovalPatchContext | null> {
  const result = await client.query(
    `${PATCH_CONTEXT_SELECT}
      WHERE p.id = $1
      LIMIT 1`,
    [patchId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapApprovalContextRow(row);
}

export async function loadApprovalContextByApprovalId(
  client: TenantClient,
  approvalId: string,
): Promise<ApprovalPatchContext | null> {
  const approval = await client.query(
    `SELECT patch_id, failure_id FROM approvals WHERE id = $1 LIMIT 1`,
    [approvalId],
  );
  const row = approval.rows[0];
  if (row === undefined) return null;
  const patchId = nullableString(row.patch_id);
  if (patchId !== null) return loadApprovalContext(client, patchId);
  const failureId = nullableString(row.failure_id);
  if (failureId === null) return null;
  const latest = await client.query(
    `${PATCH_CONTEXT_SELECT}
      WHERE p.failure_id = $1
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT 1`,
    [failureId],
  );
  const latestRow = latest.rows[0];
  return latestRow === undefined ? null : mapApprovalContextRow(latestRow);
}

export async function loadVerifyContext(
  client: TenantClient,
  patchId: string,
): Promise<VerifyProdContext | null> {
  const result = await client.query(
    `${VERIFY_CONTEXT_SELECT}
      WHERE p.id = $1
      LIMIT 1`,
    [patchId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapVerifyContextRow(row);
}

export async function loadVerifyContextByApprovalId(
  client: TenantClient,
  approvalId: string,
): Promise<VerifyProdContext | null> {
  const result = await client.query(
    `${VERIFY_CONTEXT_SELECT}
      WHERE a.id = $1
      LIMIT 1`,
    [approvalId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapVerifyContextRow(row);
}

export async function loadVerifyContextForFailure(
  client: TenantClient,
  failureId: string,
): Promise<VerifyProdContext | null> {
  const result = await client.query(
    `${VERIFY_CONTEXT_SELECT}
      WHERE p.failure_id = $1
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT 1`,
    [failureId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapVerifyContextRow(row);
}
