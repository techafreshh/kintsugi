/**
 * LLM port (issue #95): provider-neutral raw completion boundary for the v2
 * diagnosis stage. `createLLMPort(env)` selects the deterministic mock when
 * `KINTSUGI_MOCK_LLM` is enabled, else OpenRouter/DeepSeek when configured
 * with a key, else a zero-network off port.
 */
import { isMockLLMEnabled, MockLLM } from "./mock.js";
import { DeepSeekLLM, OpenRouterLLM } from "./providers.js";

export type LlmMode = "mock" | "openrouter" | "deepseek" | "off";

export interface LlmCompletionResult {
  text: string;
  model: string;
  mode: LlmMode;
  tokensIn: number;
  tokensOut: number;
  cost: number;
}

export interface LLMPort {
  readonly name: string;
  readonly mode: LlmMode;
  complete(prompt: string): Promise<LlmCompletionResult>;
}

/** Zero-network off port: every completion throws so the stage stays inert. */
export class OffLLM implements LLMPort {
  readonly name = "off";
  readonly mode: LlmMode = "off";

  async complete(_prompt: string): Promise<LlmCompletionResult> {
    throw new Error("llm off: no provider is configured (set KINTSUGI_MOCK_LLM or LLM_PROVIDER)");
  }
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function hasKey(env: NodeJS.ProcessEnv, key: string): boolean {
  return trimmed(env[key]) !== "";
}

export function createLLMPort(env: NodeJS.ProcessEnv = process.env): LLMPort {
  if (isMockLLMEnabled(env)) {
    return new MockLLM(env);
  }
  const provider = trimmed(env.LLM_PROVIDER).toLowerCase();
  if (provider === "openrouter" && hasKey(env, "OPENROUTER_API_KEY")) {
    return new OpenRouterLLM(env);
  }
  if (provider === "deepseek" && hasKey(env, "DEEPSEEK_API_KEY")) {
    return new DeepSeekLLM(env);
  }
  return new OffLLM();
}
