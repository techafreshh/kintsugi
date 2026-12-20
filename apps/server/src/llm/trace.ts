/**
 * LLM trace contracts (issue #95): framework- and SQL-free record/input
 * shapes plus the trace writer/reader ports. Prompt and response text is
 * capped before persistence so hostile payloads cannot bloat trace rows.
 */

export const TRACE_TEXT_CAP = 32_000;

export interface LlmTraceInput {
  tenantId: string;
  failureId: string;
  diagnosisId?: string | null;
  stage?: string;
  model: string;
  mode: string;
  durationMs: number;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  prompt?: string | null;
  response?: string | null;
  parsedVerdict?: unknown;
  error?: string | null;
}

export interface LlmTraceRecord {
  id: string;
  tenantId: string;
  failureId: string | null;
  diagnosisId: string | null;
  stage: string;
  model: string | null;
  mode: string | null;
  durationMs: number;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  prompt: string | null;
  response: string | null;
  parsedVerdict: unknown;
  error: string | null;
  createdAt: string;
}

export interface LlmTraceWriter {
  insert(input: LlmTraceInput): Promise<LlmTraceRecord | null>;
}

export interface LlmTraceReader {
  listByFailure(tenantId: string, failureId: string): Promise<LlmTraceRecord[]>;
}

export type LlmTraceRepository = LlmTraceWriter & LlmTraceReader;

/** Caps trace text without throwing; non-strings become null. */
export function capTraceText(
  value: unknown,
  cap: number = TRACE_TEXT_CAP,
): string | null {
  if (typeof value !== "string") return null;
  if (value.length <= cap) return value;
  return value.slice(0, cap);
}
