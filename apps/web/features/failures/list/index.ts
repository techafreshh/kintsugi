/** Public barrel for the failures list feature (issue #104). */

export { FailuresListPage } from "./failures-list-page";
export { fetchFailures } from "./client";
export {
  buildFailureSearchParams,
  collectInstanceOptions,
  EMPTY_FAILURE_FILTERS,
  filterFailures,
  hasActiveFailureFilters,
  parseFailureFilters,
} from "./filters";
export {
  CANONICAL_FAILURE_STATUSES,
  DEFINED_FAILURE_STATUSES,
  FAILURE_FILTER_STATUSES,
  collectFailureStatuses,
  countFailuresByStatus,
  failureStatusBadgeVariant,
  failureStatusLabel,
  normalizeFailureStatusKey,
  normalizeStatusKey,
  REPLAY_FAILED_STATUS,
  statusBadgeVariant,
  statusLabel,
} from "./status";
export {
  FAILURES_APP_PATH,
  FAILURES_LIST_PATH,
  failureDetailPath,
} from "./paths";
export type {
  FailureFilters,
  FailureInstanceOption,
  FailureListItem,
  FetchFailuresResult,
} from "./types";
