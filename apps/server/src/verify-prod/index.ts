/** Public post-publish verification domain barrel (issue #101). */
export {
  createVerifyProdService,
  type VerifyProdServiceOptions,
} from "./service.js";
export {
  DEFAULT_WINDOW_MS,
  computeMttrMs,
  isSuccessfulExecution,
  isVerificationWindowExpired,
  normalizeExecutionList,
  parseTimestampMs,
  selectVerificationExecution,
  type MttrInput,
  type SelectExecutionOptions,
  type SelectedExecution,
} from "./select.js";
export {
  createVerifyProdJobProcessor,
  parseVerifyProdJobData,
} from "./handler.js";
export { createVerifyProdEnqueuer } from "./enqueue.js";
export type {
  ListExecutionsQuery,
  VerifyClientResolver,
  VerifyClientResolverInput,
  VerifyExecutionsClient,
  VerifyProdContext,
  VerifyProdEnqueuer,
  VerifyProdJob,
  VerifyProdOutcome,
  VerifyProdRepository,
  VerifyProdService,
  VerifyRecordOutcome,
  VerifyVerifiedInput,
  VerifyExecutionSummary,
} from "./types.js";
