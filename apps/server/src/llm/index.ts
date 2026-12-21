/** Public LLM surface: port selection, mock, providers, schema, prompts, traces. */
export {
  OffLLM,
  createLLMPort,
  type LLMPort,
  type LlmCompletionResult,
  type LlmMode,
} from "./port.js";
export {
  MockLLM,
  extractPromptData,
  isKnownMockScenarioToken,
  isMockLLMEnabled,
  normalizeMockScenario,
  resolveMockRawOverride,
  resolveMockScenario,
  type MockScenario,
} from "./mock.js";
export { DeepSeekLLM, OpenRouterLLM } from "./providers.js";
export {
  diagnosisVerdictSchema,
  evidencePointerSchema,
  parseDiagnosisVerdict,
  stripCodeFence,
  type DiagnosisVerdict,
  type DiagnosisVerdictParseResult,
} from "./schema.js";
export {
  PROMPT_PREAMBLE,
  SCHEMA_INSTRUCTION,
  buildLlmDiagnosisPrompt,
  buildLlmDiagnosisPromptResult,
  wrapInData,
  type LlmDiagnosisPromptInput,
  type LlmDiagnosisPromptResult,
  type PromptEvidenceCandidate,
  type PromptFailureContext,
} from "./prompts.js";
export {
  TRACE_TEXT_CAP,
  capTraceText,
  type LlmTraceInput,
  type LlmTraceReader,
  type LlmTraceRecord,
  type LlmTraceRepository,
  type LlmTraceWriter,
} from "./trace.js";
export { scrubSecretsInText } from "../security/secrets.js";
