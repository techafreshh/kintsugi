/** Public barrel for the approvals queue feature (issue #106/#417/#477). */

export { ApprovalsPage } from "./approvals-page";
export { ApprovalReview } from "./approval-review";
export { fetchApprovals, performApprovalAction } from "./client";
export {
  APPROVALS_PATH,
  APPROVAL_OWNER_ONLY_REASON,
  approvalActionCopy,
  approvalActionDisabledReason,
  approvalActionPath,
  approvalFeedbackTitle,
  approvalReplayPassed,
  availableActionsForStatus,
  canonicalActionStatus,
  isApprovalQueueVisible,
  isAwaitingDecision,
  isRollbackEligible,
  parseSelectedPatchId,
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
  filterApprovalQueueByPatch,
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
  normalizePatchStatusKey,
  normalizeStatusKey,
  opSummaryLabel,
  outcomeBadgeVariant,
  outcomeLabel,
  patchStatusBadgeVariant,
  patchStatusLabel,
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
