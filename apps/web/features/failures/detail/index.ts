/** Public barrel for the failure detail feature (issue #105). */

export { FailureDetailPage } from "./failure-detail-page";
export { dismissFailure, fetchFailureDetail, queueReplay } from "./client";
export type {
  DismissFailureError,
  DismissFailureResult,
  QueueReplayResult,
  ReplayQueueError,
} from "./client";
export { FailureDismissControl } from "./dismiss-control";
export type { FailureDismissControlProps } from "./dismiss-control";
export {
  DISMISS_ALREADY_REASON,
  DISMISS_BLOCKED_REASON,
  DISMISS_MALFORMED_MESSAGE,
  DISMISS_NETWORK_MESSAGE,
  DISMISS_PREVIEW_REASON,
  DISMISS_UNAVAILABLE_REASON,
  dismissDisabledReason,
  dismissErrorMessage,
  isDismissibleStatus,
} from "./dismiss-actions";
export { ReplayQueueControl } from "./replay-control";
export type { ReplayQueueControlProps } from "./replay-control";
export {
  REPLAY_POLL_INTERVAL_MS,
  REPLAY_POLL_MAX_ATTEMPTS,
  REPLAY_STRATEGY_CHOICES,
  hasInFlightReplay,
  isReplayInFlight,
  isReplayQueueable,
  latestPatchForReplay,
  replayQueueErrorMessage,
  replayQueueUnavailableReason,
  replayStrategyLabel,
} from "./replay-actions";
export type {
  ReplayQueueStrategy,
  ReplayStrategyChoice,
} from "./replay-actions";
export { parseFailureDetail } from "./parse";
export {
  REVIEW_LINK_NO_PATCH_REASON,
  approvalReviewLink,
  isApprovalReviewableStatus,
} from "./review-actions";
export type { ApprovalReviewLink } from "./review-actions";
export { parseRecurrence } from "./parse-recurrence";
export { parsePatchValidation } from "./parse-validation";
export { PatchValidationResult } from "./patch-validation";
export { RecurrenceCard } from "./recurrence-card";
export {
  APPROVALS_APP_PATH,
  FAILURES_BACK_PATH,
  approvalsPath,
  artifactApiPath,
  artifactIdFromKey,
  parseFailureIdFromPath,
} from "./paths";
export {
  assertionBadgeVariant,
  assertionResultLabel,
  formatConfidence,
  formatDuration,
  formatJsonValue,
  formatPatchOpDetail,
  formatPatchOpTarget,
  isTerminalReplayOutcome,
  outcomeBadgeVariant,
  outcomeLabel,
  replayCountLabel,
  riskBadgeVariant,
  riskLabel,
  showReplayStatusBadge,
  timelineStatusBadgeVariant,
  validationBadgeVariant,
  validationCheckLabel,
  validationChecksSummary,
  validationStatusLabel,
} from "./format";
export type {
  FailureDetail,
  FailureDetailArtifact,
  FailureDetailAssertion,
  FailureDetailDiagnosis,
  FailureDetailDiff,
  FailureDetailDiffChange,
  FailureDetailEvidence,
  FailureDetailPatch,
  FailureDetailPatchOp,
  FailureDetailPatchValidation,
  FailureDetailPatchValidationCheck,
  FailureDetailPriorFailure,
  FailureDetailRecurrence,
  FailureDetailReplay,
  FailureDetailRollbackProposal,
  FailureDetailTimelineNode,
  FailureDetailTrace,
  FetchFailureDetailResult,
} from "./types";
