/** Public barrel for the instances screen feature (issue #107). */

export { InstancesPage } from "./instances-page";
export {
  createInstance,
  disconnectInstance,
  fetchInstances,
  fetchLastEvents,
  rotateInstanceKey,
  sendTestFailure,
} from "./client";
export {
  availableInstanceActions,
  instanceActionCopy,
  instanceCountLabel,
  instanceEndpoint,
  instanceFeedbackTitle,
  INSTANCES_API_PATH,
  INSTANCES_NAV_PATH,
  INSTANCES_PATH,
  isActiveInstance,
  isDisconnectedInstance,
  isValidBaseUrl,
  rotateKeyEndpoint,
  testFailureEndpoint,
  validateOnboardingForm,
} from "./actions";
export {
  apiMessageFrom,
  parseCreatePayload,
  parseDisconnectPayload,
  parseInstanceItem,
  parseInstancesPayload,
  parseLastEventEntries,
  parseRotatePayload,
  parseTestFailurePayload,
} from "./parse";
export {
  applyDisconnectSuccess,
  applyInstanceUpdated,
  clearRowFeedback,
  latestFailureByInstance,
  setRowFeedback,
} from "./state";
export {
  buildErrorWorkflow,
  ERROR_WORKFLOW_FILENAME,
  errorWorkflowFilename,
  serializeErrorWorkflow,
} from "./error-workflow";
export {
  deploymentBadgeVariant,
  deploymentTypeLabel,
  healthBadgeVariant,
  healthLabel,
  lastCheckedLabel,
  lastEventBadgeVariant,
  lastEventStatusLabel,
  lastEventTimestampLabel,
  scopeBadgeLabel,
  scopeState,
  scopeSummary,
  scopeWarning,
  statusBadgeVariantFor,
  statusLabel,
} from "./format";
export type {
  CreateInstanceResult,
  DisconnectResult,
  FetchInstancesResult,
  FetchLastEventsResult,
  InstanceAction,
  InstanceDialogTarget,
  InstanceItem,
  InstanceLastEvent,
  InstanceRowFeedback,
  LastEventEntry,
  OnboardingFieldErrors,
  OnboardingInput,
  OnboardingValidation,
  OneTimeCredentials,
  RotateKeyResult,
  SendTestFailureResult,
} from "./types";
export type { ScopeState, ScopeWarning } from "./format";
