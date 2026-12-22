/**
 * Approval domain contracts (issue #101): patch/approval context, snapshot
 * artifact ports, repository port, client resolver, verify enqueuer, and
 * approve/rollback/send-back/dismiss service outcomes. Framework-, SQL-, and
 * HTTP-free.
 */
import type { FailureDiagnosis } from "../failures/types.js";
import type {
  ApprovePublishedOutcome,
  PublishClient,
  RollbackPublishedOutcome,
} from "../publish/types.js";
import type { ReplayRecord } from "../replay/types.js";

/** Approval replay summary is the full latest replay record (review surface). */
export type ApprovalReplaySummary = ReplayRecord;

export interface ApprovalPatchContext {
  id: string;
  tenantId: string;
  failureId: string | null;
  instanceId: string | null;
  workflowId: string | null;
  status: string;
  failureStatus: string | null;
  patch: unknown;
  riskLevel: string | null;
  failurePayload: unknown;
  payloadObjectKey: string | null;
  executionObjectKey: string | null;
  workflowObjectKey: string | null;
  approvalId: string | null;
  approvalStatus: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  diagnosis: FailureDiagnosis | null;
  latestReplay: ApprovalReplaySummary | null;
  snapshotArtifactKey: string | null;
  snapshotVersionId: string | null;
  publishedVersionId: string | null;
  publishedAt: string | null;
  rolledBackAt: string | null;
  restoredVersionId: string | null;
  verifiedAt: string | null;
  verifiedExecutionId: string | null;
  mttrMs: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalSnapshotInput {
  tenantId: string;
  patchId: string;
  failureId: string | null;
  snapshotArtifactKey: string;
  snapshotVersionId: string | null;
  workflowId: string | null;
  instanceId: string | null;
  actor: string;
}

export interface ApprovalPublishConflictInput {
  tenantId: string;
  patchId: string;
  failureId: string | null;
  actor: string;
  message: string;
  reason: string | null;
  detail: string | null;
  operation: string;
  snapshotArtifactKey: string | null;
  snapshotVersionId: string | null;
}

export interface ApprovalPublishFailureInput {
  tenantId: string;
  patchId: string;
  failureId: string | null;
  actor: string;
  message: string;
  operation: string;
  snapshotArtifactKey: string | null;
  snapshotVersionId: string | null;
}

export interface ApprovalPublishedInput {
  tenantId: string;
  patchId: string;
  actor: string;
  publishedVersionId: string | null;
  publishedAt: string;
  publicationStatus: string;
  snapshotVersionId: string | null;
}

export interface ApprovalRolledBackInput {
  tenantId: string;
  patchId: string;
  actor: string;
  restoredVersionId: string | null;
  publishedVersionId: string | null;
  rolledBackAt: string;
  publicationStatus: string;
  snapshotVersionId: string | null;
}

export interface ApprovalSentBackInput {
  tenantId: string;
  patchId: string;
  actor: string;
  message?: string | null;
  reason?: string | null;
}

export interface ApprovalDismissedInput {
  tenantId: string;
  patchId: string;
  actor: string;
  reason?: string | null;
}

export interface ApprovalRejectedInput {
  tenantId: string;
  patchId: string;
  actor: string;
  reason?: string | null;
  message?: string | null;
}

export type ApprovalRecordOutcome =
  | { status: "ok"; context: ApprovalPatchContext }
  | { status: "not_found" }
  | { status: "invalid_status"; currentStatus: string };

export interface ApprovalRepository {
  findPatchContext(
    tenantId: string,
    patchId: string,
  ): Promise<ApprovalPatchContext | null>;
  findByApprovalId(
    tenantId: string,
    approvalId: string,
  ): Promise<ApprovalPatchContext | null>;
  listQueue(tenantId: string): Promise<ApprovalPatchContext[]>;
  recordSnapshot(input: ApprovalSnapshotInput): Promise<ApprovalRecordOutcome>;
  recordPublishConflict(input: ApprovalPublishConflictInput): Promise<void>;
  recordPublishFailure(input: ApprovalPublishFailureInput): Promise<void>;
  markPublished(input: ApprovalPublishedInput): Promise<ApprovalRecordOutcome>;
  markRolledBack(input: ApprovalRolledBackInput): Promise<ApprovalRecordOutcome>;
  markSentBack(input: ApprovalSentBackInput): Promise<ApprovalRecordOutcome>;
  markDismissed(input: ApprovalDismissedInput): Promise<ApprovalRecordOutcome>;
  markRejected(input: ApprovalRejectedInput): Promise<ApprovalRecordOutcome>;
}

export interface ApprovalArtifactInput {
  tenantId: string;
  id: string;
  data: string;
  contentType: string;
}

export interface ApprovalArtifactWriter {
  store(input: ApprovalArtifactInput): unknown | Promise<unknown>;
}

export interface ApprovalArtifactReader {
  read(key: string): unknown | Promise<unknown>;
}

export interface ApprovalClientResolverInput {
  tenantId: string;
  instanceId: string | null;
  workflowId: string | null;
}

export type ApprovalClientResolver = (
  input: ApprovalClientResolverInput,
) => PublishClient | null | Promise<PublishClient | null>;

export interface ApprovalVerifyJob {
  tenantId: string;
  patchId: string;
  failureId: string | null;
  publishedVersionId: string | null;
  publishedAt: string | null;
}

export interface ApprovalVerifyEnqueuer {
  enqueue(job: ApprovalVerifyJob): Promise<unknown> | unknown;
}

export interface ApprovalServiceInput {
  tenantId: string;
  patchId: string;
  actor?: string;
}

export interface ApprovalConflictOutcome {
  status: "conflict";
  code: string;
  message: string;
  httpStatus: 409;
  reason?: string | null;
  detail?: string | null;
  operation?: string;
  patchId?: string;
  failureId?: string | null;
  context?: ApprovalPatchContext;
}

export interface ApprovalUpstreamOutcome {
  status: "upstream_error";
  code?: string;
  message: string;
  httpStatus?: number | null;
  reason?: string | null;
  detail?: string | null;
  patchId?: string;
  failureId?: string | null;
  context?: ApprovalPatchContext;
}

export type ApprovalApproveOutcome =
  | {
      status: "published";
      context: ApprovalPatchContext;
      publish: ApprovePublishedOutcome;
      snapshotArtifactId: string;
      snapshotArtifactKey: string;
      snapshotVersionId: string | null;
    }
  | { status: "not_found" }
  | ApprovalConflictOutcome
  | ApprovalUpstreamOutcome;

export type ApprovalRollbackOutcome =
  | {
      status: "rolled_back";
      context: ApprovalPatchContext;
      publish: RollbackPublishedOutcome;
      snapshotArtifactKey: string | null;
      snapshotVersionId: string | null;
    }
  | { status: "not_found" }
  | ApprovalConflictOutcome
  | ApprovalUpstreamOutcome;

export type ApprovalMutationOutcome =
  | {
      status: "sent_back" | "dismissed" | "rejected";
      context: ApprovalPatchContext;
    }
  | { status: "not_found" }
  | ApprovalConflictOutcome
  | ApprovalUpstreamOutcome;

export interface ApprovalService {
  approve(input: ApprovalServiceInput): Promise<ApprovalApproveOutcome>;
  rollback(input: ApprovalServiceInput): Promise<ApprovalRollbackOutcome>;
  sendBack(
    input: ApprovalServiceInput & { message?: string | null; reason?: string | null },
  ): Promise<ApprovalMutationOutcome>;
  dismiss(
    input: ApprovalServiceInput & { reason?: string | null },
  ): Promise<ApprovalMutationOutcome>;
  reject(
    input: ApprovalServiceInput & {
      reason?: string | null;
      message?: string | null;
    },
  ): Promise<ApprovalMutationOutcome>;
  list(tenantId: string): Promise<ApprovalPatchContext[]>;
  get(tenantId: string, id: string): Promise<ApprovalPatchContext | null>;
}
