/**
 * Approve & publish use case (issue #101): eligibility/replay checks, live
 * workflow fetch, redacted snapshot artifact + pre-publish audit persistence,
 * safe publish sequence, conflict/upstream mapping, published persistence,
 * and best-effort verify-prod enqueue.
 */
import {
  extractPatchedWorkflow,
  extractWorkflowFromDocument,
  extractWorkflowVersionId,
  isRecord,
  publishErrorStatus,
  runApprovePublish,
} from "../publish/index.js";
import {
  APPROVE_ELIGIBLE,
  canonicalStatus,
  conflict,
  fromUpstreamError,
  nowIso,
  replayPassed,
  resolveApprovalContext,
  type ApprovalRuntime,
} from "./shared.js";
import {
  buildSnapshotDocument,
  snapshotArtifactId,
  snapshotArtifactKey,
} from "./snapshot.js";
import type {
  ApprovalApproveOutcome,
  ApprovalServiceInput,
} from "./types.js";

// A dismissed/rejected failure or an already-rolled-back one is closed; its
// still-pending patch must not be published back over the closed lifecycle.
const FAILURE_APPROVE_BLOCKED = new Set([
  "dismissed",
  "rejected",
  "rolled_back",
]);

const approvePatchInFlight = new Map<string, Promise<ApprovalApproveOutcome>>();

function approvePatchInFlightKey(input: ApprovalServiceInput): string {
  return `${input.tenantId}\u0000${input.patchId}`;
}

/**
 * Coalesces concurrent approve requests for the same tenant and patch so only
 * one workflow read, snapshot capture, and publish sequence runs; the entry
 * clears on settle so sequential retries keep their normal semantics.
 */
export function approvePatch(
  runtime: ApprovalRuntime,
  input: ApprovalServiceInput,
): Promise<ApprovalApproveOutcome> {
  const key = approvePatchInFlightKey(input);
  const existing = approvePatchInFlight.get(key);
  if (existing !== undefined) return existing;
  let promise: Promise<ApprovalApproveOutcome>;
  promise = executeApprovePatch(runtime, input).finally(() => {
    if (approvePatchInFlight.get(key) === promise) {
      approvePatchInFlight.delete(key);
    }
  });
  approvePatchInFlight.set(key, promise);
  return promise;
}

async function executeApprovePatch(
  runtime: ApprovalRuntime,
  input: ApprovalServiceInput,
): Promise<ApprovalApproveOutcome> {
  const { repository } = runtime;
  const context = await resolveApprovalContext(
    repository,
    input.tenantId,
    input.patchId,
  );
  if (context === null) return { status: "not_found" };
  const status = canonicalStatus(context.status);
  if (!APPROVE_ELIGIBLE.has(status)) {
    return conflict(
      "invalid_status",
      `patch ${context.id} cannot be approved from status ${context.status}`,
      { patchId: context.id, failureId: context.failureId, context },
    );
  }
  if (FAILURE_APPROVE_BLOCKED.has(canonicalStatus(context.failureStatus))) {
    return conflict(
      "invalid_status",
      `failure ${context.failureId ?? ""} cannot be approved from status ${context.failureStatus}`,
      { patchId: context.id, failureId: context.failureId, context },
    );
  }
  if (!replayPassed(context)) {
    return conflict(
      "replay_not_passed",
      `latest replay has not passed (outcome: ${
        context.latestReplay?.outcome ?? context.latestReplay?.status ?? "unknown"
      })`,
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
  } catch (error) {
    const httpStatus = publishErrorStatus(error);
    if (httpStatus !== 404 && httpStatus !== 405) {
      return fromUpstreamError(error, "get_workflow", context);
    }
  }

  const existingArtifactKey =
    typeof context.snapshotArtifactKey === "string" &&
    context.snapshotArtifactKey.trim() !== ""
      ? context.snapshotArtifactKey.trim()
      : null;
  const existingSnapshotVersionId =
    typeof context.snapshotVersionId === "string" &&
    context.snapshotVersionId.trim() !== ""
      ? context.snapshotVersionId.trim()
      : null;
  const hasExistingSnapshot =
    existingArtifactKey !== null && existingSnapshotVersionId !== null;
  const snapshotVersionId = hasExistingSnapshot
    ? existingSnapshotVersionId
    : (extractWorkflowVersionId(liveWorkflow) ?? context.snapshotVersionId);
  let patched = extractPatchedWorkflow(context.patch, liveWorkflow);
  if (patched === null && context.workflowObjectKey !== null) {
    const workflowArtifact = await runtime.readArtifact(context.workflowObjectKey);
    const artifactWorkflow = extractWorkflowFromDocument(workflowArtifact);
    if (artifactWorkflow !== null) {
      patched = extractPatchedWorkflow(context.patch, artifactWorkflow);
    }
  }
  if (patched === null) {
    patched = isRecord(liveWorkflow) ? liveWorkflow : {};
  }

  const artifactId = snapshotArtifactId(context.id);
  const artifactKey = hasExistingSnapshot
    ? existingArtifactKey
    : snapshotArtifactKey(input.tenantId, context.id);
  if (!hasExistingSnapshot) {
    const capturedAt = nowIso(runtime.clock);
    const snapshotDocument = buildSnapshotDocument({
      tenantId: input.tenantId,
      patchId: context.id,
      failureId: context.failureId,
      workflowId: context.workflowId,
      instanceId: context.instanceId,
      workflow: liveWorkflow ?? patched,
      versionId: snapshotVersionId,
      capturedAt,
    });
    if (runtime.artifactWriter !== undefined) {
      try {
        await Promise.resolve(
          runtime.artifactWriter.store({
            tenantId: input.tenantId,
            id: artifactId,
            data: JSON.stringify(snapshotDocument),
            contentType: "application/json",
          }),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          status: "upstream_error",
          code: "snapshot_failed",
          message: `failed to store workflow snapshot: ${message}`,
          httpStatus: 500,
          patchId: context.id,
          failureId: context.failureId,
          context,
        };
      }
    }
  }

  const actor = input.actor ?? "api";
  const recorded = await repository.recordSnapshot({
    tenantId: input.tenantId,
    patchId: context.id,
    failureId: context.failureId,
    snapshotArtifactKey: artifactKey,
    snapshotVersionId,
    workflowId: context.workflowId,
    instanceId: context.instanceId,
    actor,
  });
  if (recorded.status === "not_found") return { status: "not_found" };
  if (recorded.status === "invalid_status") {
    return conflict(
      "invalid_status",
      `patch ${context.id} cannot be approved from status ${recorded.currentStatus}`,
      { patchId: context.id, failureId: context.failureId, context },
    );
  }
  const snapshotContext = recorded.context;

  const publish = await runApprovePublish({
    client,
    workflowId: context.workflowId,
    patchedWorkflow: patched,
    liveWorkflow,
    idempotencyKey: `approve-${context.id}`,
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
        snapshotArtifactKey: artifactKey,
        snapshotVersionId,
      });
    } catch {
      // Conflict audit is best effort; the 409 outcome still wins.
    }
    return conflict("publish_conflict", publish.message, {
      reason: publish.reason,
      detail: publish.detail,
      operation: publish.operation,
      patchId: context.id,
      failureId: context.failureId,
      context: snapshotContext,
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
        snapshotArtifactKey: artifactKey,
        snapshotVersionId,
      });
    } catch {
      // Failure audit is best effort; the 502 outcome still wins.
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
      context: snapshotContext,
    };
  }

  const marked = await repository.markPublished({
    tenantId: input.tenantId,
    patchId: context.id,
    actor,
    publishedVersionId: publish.publishedVersionId,
    publishedAt: publish.publishedAt,
    publicationStatus: publish.publicationStatus,
    snapshotVersionId,
  });
  if (marked.status === "not_found") return { status: "not_found" };
  if (marked.status === "invalid_status") {
    return conflict(
      "invalid_status",
      `patch ${context.id} cannot be published from status ${marked.currentStatus}`,
      { patchId: context.id, failureId: context.failureId, context: snapshotContext },
    );
  }
  if (runtime.enqueueVerify !== undefined) {
    try {
      await Promise.resolve(
        runtime.enqueueVerify.enqueue({
          tenantId: input.tenantId,
          patchId: context.id,
          failureId: context.failureId,
          publishedVersionId: publish.publishedVersionId,
          publishedAt: publish.publishedAt,
        }),
      );
    } catch {
      // Durable verification enqueue is best effort after publish.
    }
  }
  return {
    status: "published",
    context: marked.context,
    publish,
    snapshotArtifactId: artifactId,
    snapshotArtifactKey: artifactKey,
    snapshotVersionId,
  };
}
