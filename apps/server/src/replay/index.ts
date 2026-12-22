/** Public replay domain barrel (issue #97). */
export { resolveFailingNode, type FailingNodeSources } from "./failing-node.js";
export {
  REPLAY_STRATEGIES,
  isReplayStrategy,
  normalizeReplayStrategy,
  resolveReplayStrategyPort,
  selectReplayStrategy,
  strategyRequiresApproval,
  type ReplayStrategy,
  type ReplayStrategyExecution,
  type ReplayStrategyInput,
  type ReplayStrategyName,
  type ReplayStrategyPort,
  type ReplayStrategyRegistry,
  type ReplayStrategySelection,
} from "./strategy.js";
export {
  REPLAY_ASSERTION_TYPES,
  createDefaultAssertions,
  evaluateReplayAssertions,
  failedAssertionNames,
  normalizeAssertionType,
  normalizeReplayAssertion,
  normalizeReplayAssertions,
  type ReplayAssertion,
  type ReplayAssertionEvaluation,
  type ReplayAssertionType,
} from "./assertions.js";
export {
  REPLAY_OUTCOMES,
  buildReplayReport,
  deriveReplayOutcome,
  isReplayOutcome,
  normalizeReplayOutcome,
  serializeReplayLogs,
  type ReplayLogContext,
  type ReplayOutcome,
  type ReplayReport,
  type ReplayReportInput,
  type ReplayReportOptions,
} from "./report.js";
export {
  Cassette,
  buildCassette,
  buildCassetteFromExecution,
  buildCassetteFromRecorded,
  buildCassetteKey,
  cassetteKey,
  createCassette,
  createCassetteFromExecution,
  describeMockRequest,
  hashBody,
  hashRequestBody,
  lookupCassette,
  matchCassette,
  normalizeMockRequest,
  type CassetteEntry,
  type MockHttpRequest,
  type MockRequestDescription,
  type NormalizedMockRequest,
  type RecordedHttpExchange,
} from "./cassettes.js";
export {
  UNMATCHED_RESPONSE_BODY,
  createMockHttpProxy,
  createMockHttpProxyHandler,
  createMockProxy,
  createMockProxyHandler,
  type MockProxy,
  type MockProxyCall,
  type MockProxyHandler,
  type MockProxyOptions,
  type MockProxyReportInput,
  type MockProxyResponse,
  type MockProxyStats,
  type MockProxyViolation,
} from "./mock-proxy.js";
export {
  createReplayService,
  parseReplayJobData,
  type ReplayServiceOptions,
} from "./service.js";
export {
  DEFAULT_RUNNER_REQUEST_TIMEOUT_MS,
  RunnerClientError,
  canonicalJson,
  createRunnerClient,
  loadRunnerClientConfig,
  normalizeRunnerJob,
  normalizeRunnerJobPayload,
  runnerJobDigest,
  signRunnerJobToken,
  verifyRunnerJobToken,
  type RejectedRunnerJobToken,
  type RunnerClient,
  type RunnerClientConfig,
  type RunnerClientErrorCode,
  type RunnerClientOptions,
  type RunnerJobTokenOptions,
  type RunnerJobTokenVerification,
  type RunnerReport,
  type RunnerTokenClaims,
  type RunnerTokenFailureReason,
  type RunnerTokenVerifyOptions,
  type VerifiedRunnerJobToken,
} from "./runner-client.js";
export {
  createRunnerStrategies,
  createRunnerStrategy,
  type RunnerStrategyClient,
  type RunnerStrategyOptions,
} from "./runner-strategy.js";
export {
  createLocalRunnerClient,
  type LocalRunnerClientOptions,
} from "./local-runner-client.js";
export { createReplayEnqueuer } from "./enqueue.js";
export {
  checkTestRunPreflight,
  hasEvaluationTrigger,
  resolveTestRunWorkflow,
  type ResolvedTestRunWorkflow,
  type TestRunPreflight,
  type TestRunWorkflowInput,
} from "./test-run-workflow.js";
export {
  deriveTestRunOutcome,
  isTerminalTestRun,
  normalizeTestRunRecord,
} from "./test-run-normalize.js";
export {
  mapTestRunReport,
  testRunErrorExecution,
  type TestRunErrorDetails,
} from "./test-run-report.js";
export {
  createTestRunStrategy,
  type TestRunClientResolver,
  type TestRunClientResolverInput,
  type TestRunN8nClient,
  type TestRunStrategyOptions,
} from "./test-run-strategy.js";
export { canonicalJson as canonicalRunnerJson } from "./runner-token.js";
export type {
  ReplayArtifactInput,
  ReplayArtifactReader,
  ReplayArtifactWriter,
  ReplayEnqueuer,
  ReplayInsertInput,
  ReplayJob,
  ReplayPatchContext,
  ReplayPersistInput,
  ReplayPersistOutcome,
  ReplayRecord,
  ReplayRepository,
  ReplayRequestInput,
  ReplayRequestOutcome,
  ReplayResultUpdateInput,
  ReplayRunOutcome,
  ReplayService,
} from "./types.js";
