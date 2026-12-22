/**
 * Shared capture-intake seam (issue #90/#107): claims one idempotent failure
 * row, stores the raw payload artifact, enqueues the capture job, and
 * compensates artifact/failure when enqueue fails. The claim audit event is
 * appended only after the capture is durable, so compensated claims leave no
 * audit event behind (issue #439). Used by both the public webhook and the
 * authenticated test-failure route.
 */
import { buildArtifactKey } from "../artifacts/keys.js";
import type {
  CaptureArtifactWriter,
  CaptureClaimAudit,
  CaptureEnqueuer,
  CaptureJob,
  CaptureRepository,
} from "./webhook.js";

export type CaptureRecurrenceLinker = (input: {
  tenantId: string;
  failureId: string;
}) => Promise<unknown>;

export interface CaptureIntakeDeps {
  repository: CaptureRepository;
  artifacts: CaptureArtifactWriter;
  enqueue: CaptureEnqueuer;
  linkRecurrence?: CaptureRecurrenceLinker;
}

export interface CaptureIntakeAudit {
  actor?: string | null;
  action: string;
  payload: Record<string, unknown>;
}

export interface CaptureIntakeInput {
  tenantId: string;
  instanceId: string;
  executionId: string;
  rawBody: string;
  payload: Record<string, unknown>;
  workflowId: string | null;
  errorMessage: string | null;
  generateId: () => string;
  audit?: CaptureIntakeAudit;
}

export interface CaptureIntakeResult {
  failureId: string;
  created: boolean;
}

/** Claims, stores, and enqueues one capture event with compensation on failure. */
export async function intakeCapture(
  deps: CaptureIntakeDeps,
  input: CaptureIntakeInput,
): Promise<CaptureIntakeResult> {
  const { repository, artifacts, enqueue } = deps;
  const failureId = input.generateId();
  const artifactKey = buildArtifactKey(input.tenantId, failureId);
  const claim = await repository.claim({
    failureId,
    tenantId: input.tenantId,
    instanceId: input.instanceId,
    executionId: input.executionId,
    artifactKey,
    payload: input.payload,
    workflowId: input.workflowId,
    errorMessage: input.errorMessage,
  });
  if (!claim.created) {
    return { failureId: claim.failureId, created: false };
  }

  const job: CaptureJob = {
    failureId: claim.failureId,
    tenantId: input.tenantId,
    instanceId: input.instanceId,
    executionId: input.executionId,
    artifactId: claim.failureId,
    artifactKey,
    ...(input.workflowId === null ? {} : { workflowId: input.workflowId }),
  };
  try {
    artifacts.store({
      tenantId: input.tenantId,
      id: claim.failureId,
      data: input.rawBody,
      contentType: "application/json",
    });
    await enqueue.enqueue(job);
  } catch (error) {
    try {
      artifacts.delete(input.tenantId, claim.failureId);
    } catch {
      // Best-effort compensation; keep the original failure.
    }
    try {
      await repository.deleteFailure(input.tenantId, claim.failureId);
    } catch {
      // Best-effort compensation; keep the original failure.
    }
    throw error;
  }

  if (input.audit !== undefined) {
    const audit: CaptureClaimAudit = {
      actor: input.audit.actor ?? null,
      action: input.audit.action,
      payload: {
        ...input.audit.payload,
        failure_id: claim.failureId,
        instance_id: input.instanceId,
        execution_id: input.executionId,
        workflow_id: input.workflowId,
      },
    };
    try {
      await repository.recordClaimAudit(input.tenantId, audit);
    } catch {
      // Claim audit is best-effort after the capture is durable.
    }
  }

  if (deps.linkRecurrence !== undefined) {
    try {
      await deps.linkRecurrence({
        tenantId: input.tenantId,
        failureId: claim.failureId,
      });
    } catch {
      // Recurrence linkage is best-effort after the capture job is durable.
    }
  }

  return { failureId: claim.failureId, created: true };
}
