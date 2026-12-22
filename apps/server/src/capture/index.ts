/** Public capture domain surface (issue #90): config, use case, enqueue. */
export {
  DEFAULT_HOOK_RATE_LIMIT,
  DEFAULT_HOOK_RATE_WINDOW_MS,
  DEFAULT_MAX_PAYLOAD_BYTES,
  HOOK_MAX_BYTES_ENV,
  HOOK_RATE_LIMIT_ENV,
  HOOK_RATE_WINDOW_MS_ENV,
  loadHookCaptureSettings,
  type HookCaptureEnv,
  type HookCaptureSettings,
} from "./config.js";
export {
  createWebhookCaptureService,
  extractExecutionId,
  extractWorkflowId,
  type CaptureArtifactInput,
  type CaptureArtifactWriter,
  type CaptureBodyRead,
  type CaptureClaim,
  type CaptureClaimInput,
  type CaptureEnqueuer,
  type CaptureHookAuthResult,
  type CaptureHookAuthenticator,
  type CaptureHookInstance,
  type CaptureInput,
  type CaptureJob,
  type CaptureRepository,
  type WebhookCaptureOptions,
  type WebhookCaptureResult,
  type WebhookCaptureService,
} from "./webhook.js";
export { createCaptureEnqueuer } from "./enqueue.js";
export type { CaptureRecurrenceLinker } from "./intake.js";
export {
  createHookRateLimiter,
  type HookRateLimitDecision,
  type HookRateLimiter,
  type HookRateLimiterOptions,
} from "./rate-limit.js";
export {
  buildTestFailurePayload,
  createTestFailureService,
  TEST_FAILURE_MESSAGE,
  TEST_FAILURE_WORKFLOW_ID,
  type TestFailureInstance,
  type TestFailureInstanceResolver,
  type TestFailureInstanceSource,
  type TestFailureResult,
  type TestFailureService,
  type TestFailureServiceOptions,
} from "./test-failure.js";
