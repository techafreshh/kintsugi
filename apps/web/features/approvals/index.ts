/** Public barrel for the approvals queue feature (issue #106). */

export { ApprovalsPage } from "./approvals-page";
export { fetchApprovals, performApprovalAction } from "./client";
export {
  APPROVALS_PATH,
  approvalActionCopy,
  approvalActionPath,
  approvalFeedbackTitle,
  availableActionsForStatus,
  canonicalActionStatus,
  isApprovalQueueVisible,
  isAwaitingDecision,
  isRollbackEligible,
} from "./actions";
export {
  apiMessageFrom,
  parseApprovalItem,
  parseApprovalMutationPayload,
  parseApprovalsPayload,
} from "./parse";
export {
  applyApprovalFailure,
  applyApprovalSuccess,
  clearApprovalFeedback,
  setApprovalFeedback,
  visibleApprovalQueue,
} from "./queue";
export {
  approvalDiffCountLabel,
  approvalDiffCounts,
  approvalOpCountLabel,
  approvalReplaySummary,
  approvalTargetLabels,
  formatPatchOpDetail,
  formatPatchOpTarget,
  normalizeStatusKey,
  opSummaryLabel,
  outcomeBadgeVariant,
  outcomeLabel,
  riskBadgeVariant,
  riskLabel,
  statusBadgeVariant,
  statusLabel,
} from "./format";
export type {
  ApprovalAction,
  ApprovalDiff,
  ApprovalDiffChange,
  ApprovalDialogTarget,
  ApprovalFeedbackKind,
  ApprovalMutationResult,
  ApprovalPatchOp,
  ApprovalQueueItem,
  ApprovalRowFeedback,
  FetchApprovalsResult,
} from "./types";
export type {
  ApprovalActionCopy,
  ApprovalButtonVariant,
} from "./actions";
export type {
  ApprovalDiffCounts,
  ApprovalReplaySummary,
} from "./format";
