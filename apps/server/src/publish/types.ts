/**
 * Publish domain contracts (issue #101): narrow n8n write-client port and
 * approve/rollback sequencing outcomes. Framework-, SQL-, and HTTP-free.
 */

export interface PublishClient {
  getWorkflow(workflowId: string | number): Promise<unknown>;
  updateWorkflow(
    workflowId: string | number,
    workflow: Record<string, unknown>,
    options?: { idempotencyKey?: string; publishIfActive?: boolean },
  ): Promise<unknown>;
  publishWorkflow(
    workflowId: string | number,
    input:
      | string
      | {
          versionId: string;
          name?: string;
          description?: string;
          idempotencyKey?: string;
        },
    options?: { idempotencyKey?: string },
  ): Promise<unknown>;
  getPublicationStatus?(workflowId: string | number): Promise<unknown>;
  getWorkflowVersion?(
    workflowId: string | number,
    versionId: string | number,
  ): Promise<unknown>;
}

export type PublishOperation =
  | "get_workflow"
  | "update_workflow"
  | "publish_workflow"
  | "publication_status";

export interface PublishConflictOutcome {
  status: "conflict";
  httpStatus: 409;
  operation: PublishOperation;
  message: string;
  reason: string | null;
  detail: string | null;
  n8nStatus: number | null;
}

export interface PublishUpstreamOutcome {
  status: "upstream_error";
  httpStatus: number | null;
  operation: PublishOperation;
  message: string;
  reason: string | null;
  detail: string | null;
}

export interface ApprovePublishedOutcome {
  status: "published";
  workflowId: string;
  versionId: string;
  publishedVersionId: string | null;
  publishedAt: string;
  publicationStatus: string;
}

export type ApprovePublishResult =
  | ApprovePublishedOutcome
  | PublishConflictOutcome
  | PublishUpstreamOutcome;

export interface RollbackPublishedOutcome {
  status: "rolled_back";
  workflowId: string;
  restoredVersionId: string | null;
  publishedVersionId: string | null;
  rolledBackAt: string;
  publicationStatus: string;
}

export type RollbackPublishResult =
  | RollbackPublishedOutcome
  | PublishConflictOutcome
  | PublishUpstreamOutcome;

export interface PublishSequenceOptions {
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  maxPolls?: number;
  now?: () => Date | string;
}

export interface ApprovePublishInput extends PublishSequenceOptions {
  client: PublishClient;
  workflowId: string;
  patchedWorkflow: Record<string, unknown>;
  liveWorkflow?: unknown;
  idempotencyKey?: string;
}

export interface RollbackPublishInput extends PublishSequenceOptions {
  client: PublishClient;
  workflowId: string;
  snapshotVersionId?: string | null;
  liveWorkflow?: unknown;
  idempotencyKey?: string;
}
