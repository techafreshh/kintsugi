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
  parseExecutionPage,
  parseTimestampMs,
  selectVerificationExecution,
  type ExecutionPage,
  type MttrInput,
  type SelectExecutionOptions,
  type SelectedExecution,
} from "./select.js";
export {
  EXECUTION_PAGE_LIMIT,
  MAX_EXECUTION_PAGES,
  listAllExecutions,
  type ListAllExecutionsOptions,
} from "./pagination.js";
export {
  createVerifyProdJobProcessor,
  parseVerifyProdJobData,
  type VerifyProdJobProcessorOptions,
} from "./handler.js";
export {
  createVerifyProdEnqueuer,
  loadVerifyProdPollIntervalSeconds,
} from "./enqueue.js";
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
