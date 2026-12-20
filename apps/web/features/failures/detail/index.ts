/** Public barrel for the failure detail feature (issue #105). */

export { FailureDetailPage } from "./failure-detail-page";
export { fetchFailureDetail } from "./client";
export { parseFailureDetail } from "./parse";
export {
  APPROVALS_APP_PATH,
  FAILURES_BACK_PATH,
  approvalsPath,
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
  riskBadgeVariant,
  riskLabel,
  showReplayStatusBadge,
  timelineStatusBadgeVariant,
} from "./format";
export type {
  FailureDetail,
  FailureDetailAssertion,
  FailureDetailDiagnosis,
  FailureDetailDiff,
  FailureDetailDiffChange,
  FailureDetailEvidence,
  FailureDetailPatch,
  FailureDetailPatchOp,
  FailureDetailReplay,
  FailureDetailTimelineNode,
  FetchFailureDetailResult,
} from "./types";
