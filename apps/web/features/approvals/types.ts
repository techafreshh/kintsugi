/**
 * View-model contracts for the approvals queue screen (issue #106). Values are
 * normalized from the issue #101 API payloads before they reach components.
 */
import type {
  FailureDetailDiagnosis,
  FailureDetailDiff,
  FailureDetailDiffChange,
  FailureDetailPatchOp,
  FailureDetailPatchValidation,
  FailureDetailReplay,
} from "@/features/failures/detail/types";

export type ApprovalDiff = FailureDetailDiff;
export type ApprovalDiffChange = FailureDetailDiffChange;
export type ApprovalPatchOp = FailureDetailPatchOp;

export type ApprovalAction =
  | "approve"
  | "rollback"
  | "send_back"
  | "dismiss"
  | "reject";

export interface ApprovalQueueItem {
  /** Canonical patch id used for row identity and mutation endpoints. */
  id: string;
  approvalId: string | null;
  failureId: string | null;
  status: string;
  failureStatus: string | null;
  riskLevel: string | null;
  workflowId: string | null;
  instanceId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  publishedAt: string | null;
  rolledBackAt: string | null;
  diff: ApprovalDiff;
  ops: ApprovalPatchOp[];
  validation?: FailureDetailPatchValidation | null;
  changedNodes: string[];
  replayOutcome: string | null;
  replayStatus: string | null;
  diagnosis: FailureDetailDiagnosis | null;
  replay: FailureDetailReplay | null;
}

export type ApprovalFeedbackKind = "conflict" | "error";

export interface ApprovalRowFeedback {
  patchId: string;
  action: ApprovalAction;
  kind: ApprovalFeedbackKind;
  /** Verbatim API message; 409 conflict text is shown unchanged. */
  message: string;
}

export interface ApprovalDialogTarget {
  item: ApprovalQueueItem;
  action: ApprovalAction;
}

export interface ApprovalMutationSuccess {
  ok: true;
  /** Parsed response row, or null when a 200 body could not be normalized. */
  item: ApprovalQueueItem | null;
  /** Canonical outcome status (published, rolled_back, sent_back, dismissed, rejected). */
  status: string;
}

export type ApprovalMutationErrorKind =
  | "network"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "server";

export type ApprovalMutationResult =
  | ApprovalMutationSuccess
  | {
      ok: false;
      error: ApprovalMutationErrorKind;
      message: string;
    };

export type FetchApprovalsResult =
  | { ok: true; items: ApprovalQueueItem[] }
  | {
      ok: false;
      error: "network" | "unauthorized" | "forbidden" | "server" | "malformed";
      message: string;
    };
