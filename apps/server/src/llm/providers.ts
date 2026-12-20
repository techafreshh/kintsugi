/**
 * Live LLM provider adapters (issue #95): OpenRouter and DeepSeek raw
 * completion adapters on the already-pinned pi-ai stack, loaded lazily so
 * mock/off modes never touch it. Caller prompts are forwarded verbatim; the
 * diagnosis stage owns prompt building and output validation.
 */
import type {
  LLMPort,
  LlmCompletionResult,
  LlmMode,
} from "./port.js";

interface LoadedStack {
  // `any` keeps static pi-ai types out of this module's public surface.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  complete: (modelId: string, context: any, options: any) => Promise<any>;
}

interface CompletionMessage {
  content?: Array<{ type?: string; text?: string }>;
  usage?: {
    input?: number;
    output?: number;
    cost?: { total?: number };
  };
  stopReason?: string;
  errorMessage?: string;
}

interface ProviderConfig {
  readonly name: "openrouter" | "deepseek";
  readonly label: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly modelFast: string | undefined;
  readonly modelReason: string | undefined;
  readonly modelJudge: string | undefined;
  readonly fallbackModel: string;
  readonly envKey: string;
}

function optionalString(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function safeMessage(error: unknown, secret: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  const scrubbed = secret === "" ? raw : raw.split(secret).join("[REDACTED]");
  return scrubbed.length > 400 ? `${scrubbed.slice(0, 400)}…` : scrubbed;
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function textFromMessage(message: CompletionMessage): string {
  const blocks = Array.isArray(message.content) ? message.content : [];
  const texts = blocks
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string);
  const joined = texts.join("\n").trim();
  if (joined !== "") return joined;
  const detail = message.errorMessage ?? message.stopReason ?? "empty response";
  throw new Error(`no text content (${detail})`);
}

function tokensFromMessage(
  message: CompletionMessage,
  prompt: string,
  text: string,
): { tokensIn: number; tokensOut: number; cost: number } {
  const input = message.usage?.input;
  const output = message.usage?.output;
  const totalCost = message.usage?.cost?.total;
  const tokensIn =
    typeof input === "number" && Number.isFinite(input) && input >= 0
      ? Math.round(input)
      : estimateTokens(prompt);
  const tokensOut =
    typeof output === "number" && Number.isFinite(output) && output >= 0
      ? Math.round(output)
      : estimateTokens(text);
  const cost =
    typeof totalCost === "number" && Number.isFinite(totalCost) && totalCost >= 0
      ? totalCost
      : 0;
  return { tokensIn, tokensOut, cost };
}

class OpenAICompatibleLLM implements LLMPort {
  readonly name: "openrouter" | "deepseek";
  readonly mode: LlmMode;
  private readonly config: ProviderConfig;
  private stackPromise: Promise<LoadedStack> | null = null;

  constructor(config: ProviderConfig) {
    this.config = config;
    this.name = config.name;
    this.mode = config.name;
  }

  resolveModel(): string {
    return (
      this.config.modelReason ??
      this.config.modelFast ??
      this.config.modelJudge ??
      this.config.fallbackModel
    );
  }

  async complete(prompt: string): Promise<LlmCompletionResult> {
    const input = typeof prompt === "string" ? prompt : "";
    const modelId = this.resolveModel();
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const message = await this.requestOnce(modelId, input);
        const text = textFromMessage(message);
        const usage = tokensFromMessage(message, input, text);
        return {
          text,
          model: this.name,
          mode: this.mode,
          ...usage,
        };
      } catch (error) {
        lastError = error;
      }
    }
    const message = safeMessage(lastError, this.config.apiKey);
    throw new Error(`${this.config.name}: completion request failed (${message})`);
  }

  private async requestOnce(
    modelId: string,
    prompt: string,
  ): Promise<CompletionMessage> {
    const stack = await this.ensureStack();
    const message = (await stack.complete(
      modelId,
      {
        messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
      },
      { apiKey: this.config.apiKey },
    )) as CompletionMessage;
    if (message?.stopReason === "error") {
      throw new Error(message.errorMessage ?? "provider returned an error");
    }
    return message;
  }

  private ensureStack(): Promise<LoadedStack> {
    if (this.stackPromise === null) {
      this.stackPromise = this.loadStack();
    }
    return this.stackPromise;
  }

  private async loadStack(): Promise<LoadedStack> {
    const [{ createModels, createProvider, envApiKeyAuth }, { openAICompletionsApi }] =
      await Promise.all([
        import("@earendil-works/pi-ai"),
        import("@earendil-works/pi-ai/api/openai-completions.lazy"),
      ]);
    const config = this.config;
    const baseUrl = config.baseUrl.replace(/\/+$/, "");
    const distinctIds = [
      ...new Set(
        [config.modelFast, config.modelReason, config.modelJudge, config.fallbackModel].filter(
          (id): id is string => id !== undefined,
        ),
      ),
    ];
    const models = distinctIds.map((id) => ({
      id,
      name: id,
      api: "openai-completions" as const,
      provider: config.name,
      baseUrl,
      input: ["text" as const],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      reasoning: false,
      contextWindow: 131072,
      maxTokens: 8192,
    }));
    const provider = createProvider({
      id: config.name,
      name: config.label,
      baseUrl,
      auth: { apiKey: envApiKeyAuth(config.envKey, [config.envKey]) },
      models,
      api: openAICompletionsApi(),
    });
    const collection = createModels();
    collection.setProvider(provider);
    const byId = new Map(models.map((model) => [model.id, model]));
    return {
      complete: (modelId: string, context: unknown, options: unknown) => {
        const model = byId.get(modelId) ?? models[0];
        return collection.complete(model, context as never, options as never);
      },
    };
  }
}

export class OpenRouterLLM extends OpenAICompatibleLLM {
  constructor(env: NodeJS.ProcessEnv = process.env) {
    const apiKey = optionalString(env.OPENROUTER_API_KEY);
    if (apiKey === undefined) {
      throw new Error("openrouter: OPENROUTER_API_KEY is required for live mode");
    }
    super({
      name: "openrouter",
      label: "OpenRouter",
      baseUrl: optionalString(env.OPENROUTER_BASE_URL) ?? "https://openrouter.ai/api/v1",
      apiKey,
      modelFast: optionalString(env.MODEL_FAST),
      modelReason: optionalString(env.MODEL_REASON),
      modelJudge: optionalString(env.MODEL_JUDGE),
      fallbackModel: "openrouter/auto",
      envKey: "OPENROUTER_API_KEY",
    });
  }
}

export class DeepSeekLLM extends OpenAICompatibleLLM {
  constructor(env: NodeJS.ProcessEnv = process.env) {
    const apiKey = optionalString(env.DEEPSEEK_API_KEY);
    if (apiKey === undefined) {
      throw new Error("deepseek: DEEPSEEK_API_KEY is required for live mode");
    }
    super({
      name: "deepseek",
      label: "DeepSeek",
      baseUrl: optionalString(env.DEEPSEEK_BASE_URL) ?? "https://api.deepseek.com/v1",
      apiKey,
      modelFast: optionalString(env.MODEL_FAST),
      modelReason: optionalString(env.MODEL_REASON),
      modelJudge: optionalString(env.MODEL_JUDGE),
      fallbackModel: "deepseek-chat",
      envKey: "DEEPSEEK_API_KEY",
    });
  }
}
