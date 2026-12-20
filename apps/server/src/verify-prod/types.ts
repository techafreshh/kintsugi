/**
 * Post-publish verification contracts (issue #101): verification context,
 * execution-list client port, repository port, durable job/enqueuer, and
 * poll outcomes. Framework-, SQL-, and HTTP-free.
 */
export interface VerifyProdContext {
  id: string;
  tenantId: string;
  failureId: string | null;
  instanceId: string | null;
  workflowId: string | null;
  status: string;
  failureStatus: string | null;
  patch: unknown;
  failurePayload: unknown;
  payloadObjectKey: string | null;
  executionObjectKey: string | null;
  workflowObjectKey: string | null;
  snapshotArtifactKey: string | null;
  snapshotVersionId: string | null;
  publishedVersionId: string | null;
  publishedAt: string | null;
  rolledBackAt: string | null;
  restoredVersionId: string | null;
  verifiedAt: string | null;
  verifiedExecutionId: string | null;
  mttrMs: number | null;
  failureExecutionId: string | null;
  failureCreatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VerifyExecutionSummary {
  id: string;
  workflowId: string | null;
  status: string | null;
  finished: boolean | null;
  startedAt: string | null;
  stoppedAt: string | null;
}

export interface ListExecutionsQuery {
  workflowId?: string;
  status?: string;
  limit?: number;
  cursor?: string;
}

export interface VerifyExecutionsClient {
  listExecutions(options?: ListExecutionsQuery): Promise<unknown>;
}

export interface VerifyClientResolverInput {
  tenantId: string;
  instanceId: string | null;
}

export type VerifyClientResolver = (
  input: VerifyClientResolverInput,
) =>
  | VerifyExecutionsClient
  | null
  | undefined
  | Promise<VerifyExecutionsClient | null | undefined>;

export interface VerifyVerifiedInput {
  tenantId: string;
  patchId: string;
  verifiedAt: string;
  verifiedExecutionId: string;
  mttrMs: number;
  actor?: string;
}

export type VerifyRecordOutcome =
  | { status: "ok"; context: VerifyProdContext }
  | { status: "not_found" }
  | { status: "invalid_status"; currentStatus: string };

export interface VerifyProdRepository {
  findContext(
    tenantId: string,
    patchId: string,
  ): Promise<VerifyProdContext | null>;
  findContextByApprovalId?(
    tenantId: string,
    approvalId: string,
  ): Promise<VerifyProdContext | null>;
  findLatestForFailure(
    tenantId: string,
    failureId: string,
  ): Promise<VerifyProdContext | null>;
  markVerified(input: VerifyVerifiedInput): Promise<VerifyRecordOutcome>;
}

export interface VerifyProdJob {
  tenantId: string;
  patchId: string | null;
  failureId: string | null;
  publishedVersionId: string | null;
  publishedAt: string | null;
  attempt?: number;
  delaySeconds?: number;
}

export interface VerifyProdEnqueuer {
  enqueue(job: VerifyProdJob): Promise<unknown>;
}

export type VerifyProdOutcome =
  | {
      status: "verified";
      context: VerifyProdContext;
      verifiedAt: string;
      verifiedExecutionId: string;
      executionId: string;
      mttrMs: number;
      mttrSeconds: number;
      alreadyVerified: boolean;
      message: string;
    }
  | {
      status: "pending";
      context: VerifyProdContext;
      expired: boolean;
      message: string;
    }
  | { status: "not_found" }
  | {
      status: "conflict";
      code: string;
      message: string;
      currentStatus?: string;
      context?: VerifyProdContext;
    }
  | {
      status: "upstream_error";
      message: string;
      detail?: string | null;
      reason?: string | null;
      httpStatus?: number | null;
      context?: VerifyProdContext;
    };

export interface VerifyProdService {
  poll(input: {
    tenantId: string;
    patchId?: string | null;
    failureId?: string | null;
  }): Promise<VerifyProdOutcome>;
  getState(
    tenantId: string,
    patchId: string,
  ): Promise<VerifyProdOutcome>;
}
