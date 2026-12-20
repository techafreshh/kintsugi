/**
 * Approval/patch context HTTP serialization (issue #101): exposes patch,
 * approval, replay summary, snapshot, publish, rollback, verification, and
 * MTTR fields with snake_case names shared by all approval routes.
 */
import type { ApprovalPatchContext } from "../approvals/index.js";
import { serializePatch } from "./failures.js";

function mttrSeconds(ms: number | null): number | null {
  return ms === null ? null : Math.round(ms / 1000);
}

function artifactIdFromKey(key: string | null): string | null {
  if (key === null) return null;
  const parts = key.split("/");
  return parts.length === 3 ? parts[2]! : key;
}

export function serializeApprovalContext(
  context: ApprovalPatchContext,
  options: { preferPatchId?: boolean } = {},
): Record<string, unknown> {
  const serializedPatch = serializePatch({
    id: context.id,
    tenantId: context.tenantId,
    failureId: context.failureId,
    diagnosisId: null,
    status: context.status,
    riskLevel: context.riskLevel,
    snapshotArtifactKey: context.snapshotArtifactKey,
    snapshotVersionId: context.snapshotVersionId,
    publishedVersionId: context.publishedVersionId,
    publishedAt: context.publishedAt,
    rolledBackAt: context.rolledBackAt,
    restoredVersionId: context.restoredVersionId,
    verifiedAt: context.verifiedAt,
    verifiedExecutionId: context.verifiedExecutionId,
    mttrMs: context.mttrMs,
    patch: context.patch,
    createdAt: context.createdAt,
    updatedAt: context.updatedAt,
  });
  const replay = context.latestReplay;
  const replaySummary =
    replay === null
      ? null
      : {
          id: replay.id,
          status: replay.status,
          outcome: replay.outcome,
          created_at: replay.createdAt,
        };
  const replayOutcome =
    replay === null ? null : (replay.outcome ?? replay.status);
  return {
    ok: true,
    id:
      options.preferPatchId === true
        ? context.id
        : (context.approvalId ?? context.id),
    approval_id: context.approvalId,
    patch_id: context.id,
    failure_id: context.failureId,
    tenant_id: context.tenantId,
    instance_id: context.instanceId,
    workflow_id: context.workflowId,
    status: context.status,
    patch_status: context.status,
    failure_status: context.failureStatus,
    approval_status: context.approvalStatus,
    decided_by: context.decidedBy,
    decided_at: context.decidedAt,
    risk_level: context.riskLevel,
    risk: context.riskLevel,
    patch: serializedPatch,
    ops: serializedPatch.ops ?? null,
    diff: serializedPatch.diff ?? null,
    changed_nodes: serializedPatch.changed_nodes ?? [],
    affected_nodes: serializedPatch.affected_nodes ?? [],
    replay: replaySummary,
    latest_replay: replaySummary,
    replay_outcome: replayOutcome,
    replay_status: replay?.status ?? null,
    snapshot_artifact_key: context.snapshotArtifactKey,
    snapshot_artifact_id: artifactIdFromKey(context.snapshotArtifactKey),
    snapshot_version_id: context.snapshotVersionId,
    published_version_id: context.publishedVersionId,
    published_at: context.publishedAt,
    rolled_back_at: context.rolledBackAt,
    restored_version_id: context.restoredVersionId,
    verified_at: context.verifiedAt,
    verified_execution_id: context.verifiedExecutionId,
    mttr_ms: context.mttrMs,
    mttr_seconds: mttrSeconds(context.mttrMs),
    mttr: context.mttrMs,
    created_at: context.createdAt,
    updated_at: context.updatedAt,
  };
}
