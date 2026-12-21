/**
 * Rollback use case (issue #101): loads the stored snapshot version (with
 * failure workflow artifact fallback), republishes it through the publish
 * sequence, and marks patch/failure/approval rolled_back.
 */
import { runRollbackPublish } from "../publish/index.js";
import {
  ROLLBACK_ELIGIBLE,
  canonicalStatus,
  conflict,
  nowIso,
  resolveApprovalContext,
  type ApprovalRuntime,
} from "./shared.js";
import {
  extractSnapshotDocument,
  snapshotArtifactKey,
} from "./snapshot.js";
import type {
  ApprovalRollbackOutcome,
  ApprovalServiceInput,
} from "./types.js";

const rollbackPatchInFlight = new Map<string, Promise<ApprovalRollbackOutcome>>();

function rollbackPatchInFlightKey(input: ApprovalServiceInput): string {
  return `${input.tenantId}\u0000${input.patchId}`;
}

/**
 * Coalesces concurrent rollback requests for the same tenant and patch so only
 * one snapshot publish sequence and rollback transition runs; the entry clears
 * on settle so sequential retries keep their normal conflict semantics.
 */
export function rollbackPatch(
  runtime: ApprovalRuntime,
  input: ApprovalServiceInput,
): Promise<ApprovalRollbackOutcome> {
  const key = rollbackPatchInFlightKey(input);
  const existing = rollbackPatchInFlight.get(key);
  if (existing !== undefined) return existing;
  let promise: Promise<ApprovalRollbackOutcome>;
  promise = executeRollbackPatch(runtime, input).finally(() => {
    if (rollbackPatchInFlight.get(key) === promise) {
      rollbackPatchInFlight.delete(key);
    }
  });
  rollbackPatchInFlight.set(key, promise);
  return promise;
}

async function executeRollbackPatch(
  runtime: ApprovalRuntime,
  input: ApprovalServiceInput,
): Promise<ApprovalRollbackOutcome> {
  const { repository } = runtime;
  const context = await resolveApprovalContext(
    repository,
    input.tenantId,
    input.patchId,
  );
  if (context === null) return { status: "not_found" };
  const status = canonicalStatus(context.status);
  if (!ROLLBACK_ELIGIBLE.has(status)) {
    return conflict(
      "invalid_status",
      `patch ${context.id} cannot be rolled back from status ${context.status}`,
      { patchId: context.id, failureId: context.failureId, context },
    );
  }
  if (context.instanceId === null) {
    return conflict("instance_unavailable", "patch has no n8n instance configured", {
      patchId: context.id,
      failureId: context.failureId,
      context,
    });
  }
  if (context.workflowId === null) {
    return conflict("workflow_unavailable", "patch has no n8n workflow id configured", {
      patchId: context.id,
      failureId: context.failureId,
      context,
    });
  }
  const client = await Promise.resolve(
    runtime.resolveClient({
      tenantId: input.tenantId,
      instanceId: context.instanceId,
      workflowId: context.workflowId,
    }),
  );
  if (client === null || client === undefined) {
    return conflict(
      "instance_unavailable",
      "n8n instance credentials are unavailable for this patch",
      { patchId: context.id, failureId: context.failureId, context },
    );
  }

  let liveWorkflow: unknown = null;
  try {
    liveWorkflow = await client.getWorkflow(context.workflowId);
  } catch {
    liveWorkflow = null;
  }

  const snapshotKey =
    context.snapshotArtifactKey ?? snapshotArtifactKey(input.tenantId, context.id);
  let snapshotDocument = await runtime.readArtifact(snapshotKey);
  if (snapshotDocument === null && context.workflowObjectKey !== null) {
    snapshotDocument = await runtime.readArtifact(context.workflowObjectKey);
  }
  const snapshot = extractSnapshotDocument(snapshotDocument);
  const snapshotVersionId =
    snapshot.versionId ?? context.snapshotVersionId ?? null;
  if (snapshot.workflow === null && snapshotVersionId === null) {
    return conflict(
      "snapshot_missing",
      `no workflow snapshot is available to roll back patch ${context.id}`,
      { patchId: context.id, failureId: context.failureId, context },
    );
  }

  const publish = await runRollbackPublish({
    client,
    workflowId: context.workflowId,
    snapshotVersionId,
    liveWorkflow,
    idempotencyKey: `rollback-${context.id}`,
    ...(runtime.sleep === undefined ? {} : { sleep: runtime.sleep }),
    ...(runtime.pollIntervalMs === undefined
      ? {}
      : { pollIntervalMs: runtime.pollIntervalMs }),
    ...(runtime.pollTimeoutMs === undefined
      ? {}
      : { pollTimeoutMs: runtime.pollTimeoutMs }),
    ...(runtime.maxPolls === undefined ? {} : { maxPolls: runtime.maxPolls }),
    now: runtime.clock,
  });
  const actor = input.actor ?? "api";
  if (publish.status === "conflict") {
    try {
      await repository.recordPublishConflict({
        tenantId: input.tenantId,
        patchId: context.id,
        failureId: context.failureId,
        actor,
        message: publish.message,
        reason: publish.reason,
        detail: publish.detail,
        operation: publish.operation,
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId,
      });
    } catch {
      // Conflict audit is best effort.
    }
    return conflict("publish_conflict", publish.message, {
      reason: publish.reason,
      detail: publish.detail,
      operation: publish.operation,
      patchId: context.id,
      failureId: context.failureId,
      context,
    });
  }
  if (publish.status === "upstream_error") {
    try {
      await repository.recordPublishFailure({
        tenantId: input.tenantId,
        patchId: context.id,
        failureId: context.failureId,
        actor,
        message: publish.message,
        operation: publish.operation,
        snapshotArtifactKey: snapshotKey,
        snapshotVersionId,
      });
    } catch {
      // Failure audit is best effort.
    }
    return {
      status: "upstream_error",
      code: "publish_failed",
      message: publish.message,
      httpStatus: publish.httpStatus ?? 502,
      reason: publish.reason,
      detail: publish.detail,
      patchId: context.id,
      failureId: context.failureId,
      context,
    };
  }
  const marked = await repository.markRolledBack({
    tenantId: input.tenantId,
    patchId: context.id,
    actor,
    restoredVersionId: publish.restoredVersionId,
    publishedVersionId: publish.publishedVersionId,
    rolledBackAt: publish.rolledBackAt,
    publicationStatus: publish.publicationStatus,
    snapshotVersionId,
  });
  if (marked.status === "not_found") return { status: "not_found" };
  if (marked.status === "invalid_status") {
    return conflict(
      "invalid_status",
      `patch ${context.id} cannot be rolled back from status ${marked.currentStatus}`,
      { patchId: context.id, failureId: context.failureId, context },
    );
  }
  return {
    status: "rolled_back",
    context: marked.context,
    publish,
    snapshotArtifactKey: snapshotKey,
    snapshotVersionId,
  };
}
