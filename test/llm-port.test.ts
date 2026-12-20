import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import {
  DeepSeekLLM,
  MockLLM,
  OffLLM,
  OpenRouterLLM,
  createLLMPort,
  extractPromptData,
  isMockLLMEnabled,
  normalizeMockScenario,
  parseDiagnosisVerdict,
  resolveMockRawOverride,
  resolveMockScenario,
} from "../apps/server/src/llm/index.js";

const VALID_VERDICT = {
  failure_class: "complex_failure",
  root_cause: "Mock root cause",
  affected_nodes: ["HTTP Request"],
  confidence: 0.72,
  evidence: [
    { kind: "node_error", node: "HTTP Request", path: "error", quote: "boom" },
  ],
  recommended_fix: "Fix the node",
  complex: true,
};

function env(values: Record<string, string>): NodeJS.ProcessEnv {
  return values as NodeJS.ProcessEnv;
}

interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

type StubHandler = (req: RecordedRequest, res: ServerResponse) => void;

interface ChatStub {
  requests: RecordedRequest[];
  setHandler(handler: StubHandler): void;
  baseUrl(): string;
  close(): Promise<void>;
}

function jsonError(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { message } }));
}

function sseText(
  res: ServerResponse,
  options: {
    text?: string;
    finishReason?: string;
    usage?: { promptTokens: number; completionTokens: number };
  } = {},
): void {
  const text = options.text ?? "";
  const finishReason = options.finishReason ?? "stop";
  const usage = options.usage ?? { promptTokens: 5, completionTokens: 5 };
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  });
  if (text !== "") {
    const content = JSON.stringify({
      id: "chatcmpl-stub",
      object: "chat.completion.chunk",
      created: 1,
      model: "stub",
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content: text },
          finish_reason: null,
        },
      ],
    });
    res.write(`data: ${content}\n\n`);
  }
  const finish = JSON.stringify({
    id: "chatcmpl-stub",
    object: "chat.completion.chunk",
    created: 1,
    model: "stub",
    choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
    usage: {
      prompt_tokens: usage.promptTokens,
      completion_tokens: usage.completionTokens,
      total_tokens: usage.promptTokens + usage.completionTokens,
    },
  });
  res.write(`data: ${finish}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}

function expectChatRequest(req: RecordedRequest): Record<string, unknown> {
  expect(req.method).toBe("POST");
  expect(req.url.endsWith("/chat/completions")).toBe(true);
  return JSON.parse(req.body) as Record<string, unknown>;
}

/**
 * Loopback OpenAI-compatible stub: records requests and emits SSE or JSON
 * errors per test. Force-closes sockets so undici keep-alive cannot hang vitest.
 */
function startChatStub(): Promise<ChatStub> {
  const requests: RecordedRequest[] = [];
  let handler: StubHandler = (_req, res) => {
    jsonError(res, 404, "stub: no handler set");
  };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const recorded: RecordedRequest = {
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(recorded);
      handler(recorded, res);
    });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({
        requests,
        setHandler: (next) => {
          handler = next;
        },
        baseUrl: () =>
          `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        close: () =>
          new Promise((resolveClose) => {
            server.closeIdleConnections();
            server.closeAllConnections();
            server.close(() => resolveClose());
          }),
      });
    });
  });
}

let stub: ChatStub;

beforeEach(async () => {
  stub = await startChatStub();
});

afterEach(async () => {
  await stub.close();
});

describe("LLM port selection", () => {
  it("selects the mock first when KINTSUGI_MOCK_LLM is enabled", () => {
    for (const value of ["1", "true", "mock", "invalid-json"]) {
      const llm = createLLMPort(
        env({
          KINTSUGI_MOCK_LLM: value,
          LLM_PROVIDER: "openrouter",
          OPENROUTER_API_KEY: "test-key",
        }),
      );
      expect(llm).toBeInstanceOf(MockLLM);
      expect(llm.name).toBe("mock");
      expect(llm.mode).toBe("mock");
    }
  });

  it("treats blank, 0, and false as mock off and selects providers by key", () => {
    for (const value of ["", "0", "false", "off"]) {
      expect(isMockLLMEnabled(env({ KINTSUGI_MOCK_LLM: value }))).toBe(false);
    }
    expect(
      createLLMPort(
        env({ LLM_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-key" }),
      ),
    ).toBeInstanceOf(OpenRouterLLM);
    expect(
      createLLMPort(
        env({ LLM_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "test-key" }),
      ),
    ).toBeInstanceOf(DeepSeekLLM);
    expect(createLLMPort(env({}))).toBeInstanceOf(OffLLM);
    expect(
      createLLMPort(env({ LLM_PROVIDER: "openrouter", OPENROUTER_API_KEY: " " })),
    ).toBeInstanceOf(OffLLM);
  });

  it("keeps the off port network-free and failing when called", async () => {
    const llm = new OffLLM();
    expect(llm.mode).toBe("off");
    await expect(llm.complete("prompt")).rejects.toThrow(/llm off/);
  });

  it("exposes provider constructors that reject missing keys without loading pi-ai", () => {
    expect(() => new OpenRouterLLM(env({}))).toThrow(/OPENROUTER_API_KEY/);
    expect(() => new DeepSeekLLM(env({}))).toThrow(/DEEPSEEK_API_KEY/);
    const openrouter = new OpenRouterLLM(
      env({ OPENROUTER_API_KEY: "test-key", MODEL_REASON: "model-reason" }),
    );
    expect(openrouter.resolveModel()).toBe("model-reason");
  });

  it("treats unrecognized KINTSUGI_MOCK_LLM values as off so configured providers win", () => {
    for (const value of ["none", "disable", "disabled", "null", "typo", "nope"]) {
      expect(isMockLLMEnabled(env({ KINTSUGI_MOCK_LLM: value }))).toBe(false);
      expect(
        createLLMPort(
          env({
            KINTSUGI_MOCK_LLM: value,
            LLM_PROVIDER: "openrouter",
            OPENROUTER_API_KEY: "test-key",
          }),
        ),
      ).toBeInstanceOf(OpenRouterLLM);
    }
    expect(createLLMPort(env({ KINTSUGI_MOCK_LLM: "none" }))).toBeInstanceOf(OffLLM);
    for (const value of [
      "missing-root-cause",
      "missing_root_cause",
      "schema-drift",
      "invalid_json",
      "human-broke-it",
    ]) {
      expect(isMockLLMEnabled(env({ KINTSUGI_MOCK_LLM: value }))).toBe(true);
      expect(createLLMPort(env({ KINTSUGI_MOCK_LLM: value }))).toBeInstanceOf(MockLLM);
    }
  });
});

describe("mock LLM scenarios and schema", () => {
  it("resolves scenario aliases across env vars", () => {
    expect(resolveMockScenario(env({ MOCK_LLM_SCENARIO: "invalid_json" }))).toBe(
      "invalid-json",
    );
    expect(
      resolveMockScenario(env({ KINTSUGI_MOCK_LLM_SCENARIO: "missing_root_cause" })),
    ).toBe("missing-root-cause");
    expect(resolveMockScenario(env({ LLM_MOCK_SCENARIO: "missing-root" }))).toBe(
      "missing-root-cause",
    );
    expect(normalizeMockScenario("schema-drift")).toBe("valid");
    expect(resolveMockScenario(env({ KINTSUGI_MOCK_LLM: "missing-root-cause" }))).toBe(
      "missing-root-cause",
    );
    expect(resolveMockRawOverride(env({ MOCK_LLM_RESPONSE: "raw" }))).toBe("raw");
  });

  it("emits valid schema JSON with evidence picked from the data boundary", async () => {
    const llm = new MockLLM(env({ KINTSUGI_MOCK_LLM: "1" }));
    const prompt = `<data>\n${JSON.stringify({
      failing_node: { name: "Map" },
      evidence_candidates: VALID_VERDICT.evidence,
    })}\n</data>`;
    const result = await llm.complete(prompt);
    expect(result.model).toBe("mock");
    expect(result.mode).toBe("mock");
    expect(result.cost).toBe(0);
    expect(result.tokensIn).toBeGreaterThan(0);
    expect(result.tokensOut).toBeGreaterThan(0);
    const parsed = parseDiagnosisVerdict(result.text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("expected valid mock verdict");
    expect(parsed.verdict.affected_nodes).toEqual(["Map"]);
    expect(parsed.verdict.evidence).toEqual(VALID_VERDICT.evidence);
    expect(extractPromptData(prompt)).toMatchObject({ failing_node: { name: "Map" } });
  });

  it("emits invalid JSON or missing root_cause per scenario and raw override wins", async () => {
    const invalid = new MockLLM(
      env({ KINTSUGI_MOCK_LLM: "1", MOCK_LLM_SCENARIO: "invalid-json" }),
    );
    const invalidText = (await invalid.complete("<data>\n{}\n</data>")).text;
    expect(parseDiagnosisVerdict(invalidText).ok).toBe(false);

    const missing = new MockLLM(
      env({ KINTSUGI_MOCK_LLM: "1", MOCK_LLM_SCENARIO: "missing-root-cause" }),
    );
    const missingText = (await missing.complete("<data>\n{}\n</data>")).text;
    const parsed = parseDiagnosisVerdict(missingText);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) throw new Error("expected rejection");
    expect(parsed.error).toMatch(/root_cause/);

    const raw = new MockLLM(
      env({ KINTSUGI_MOCK_LLM: "1", MOCK_LLM_RESPONSE: JSON.stringify(VALID_VERDICT) }),
    );
    expect((await raw.complete("ignored")).text).toBe(JSON.stringify(VALID_VERDICT));
  });

  it("validates strict schema fields, types, bounds, and fences", () => {
    expect(parseDiagnosisVerdict(JSON.stringify(VALID_VERDICT)).ok).toBe(true);
    expect(
      parseDiagnosisVerdict(`\`\`\`json\n${JSON.stringify(VALID_VERDICT)}\n\`\`\``).ok,
    ).toBe(true);
    expect(parseDiagnosisVerdict("not json").ok).toBe(false);
    expect(
      parseDiagnosisVerdict(JSON.stringify({ ...VALID_VERDICT, confidence: 1.2 })).ok,
    ).toBe(false);
    expect(
      parseDiagnosisVerdict(JSON.stringify({ ...VALID_VERDICT, extra: true })).ok,
    ).toBe(false);
    expect(
      parseDiagnosisVerdict(
        JSON.stringify({
          ...VALID_VERDICT,
          evidence: [{ kind: "node_error", path: "x", quote: "y" }],
        }),
      ).ok,
    ).toBe(false);
  });
});

describe("provider completion offline", () => {
  it("completes an OpenRouter prompt against a local OpenAI-compatible endpoint", async () => {
    stub.setHandler((_req, res) => {
      sseText(res, {
        text: '{"ok":true}',
        usage: { promptTokens: 11, completionTokens: 7 },
      });
    });
    const prompt = "diagnose failure payload";
    const llm = new OpenRouterLLM(
      env({
        OPENROUTER_API_KEY: "test-key",
        OPENROUTER_BASE_URL: stub.baseUrl(),
        MODEL_REASON: "openrouter/mistral-7b",
      }),
    );

    const result = await llm.complete(prompt);

    expect(result).toEqual({
      text: '{"ok":true}',
      model: "openrouter",
      mode: "openrouter",
      tokensIn: 11,
      tokensOut: 7,
      cost: 0,
    });
    expect(stub.requests).toHaveLength(1);
    const req = stub.requests[0]!;
    expect(req.headers.authorization).toBe("Bearer test-key");
    const body = expectChatRequest(req);
    expect(body.model).toBe("openrouter/mistral-7b");
    expect(body.messages).toEqual([{ role: "user", content: prompt }]);
    expect(body.stream).toBe(true);
  });

  it("completes a DeepSeek prompt with MODEL_FAST routing", async () => {
    stub.setHandler((_req, res) => {
      sseText(res, {
        text: "deepseek answer",
        usage: { promptTokens: 9, completionTokens: 4 },
      });
    });
    const prompt = "fast patch prompt";
    const llm = new DeepSeekLLM(
      env({
        DEEPSEEK_API_KEY: "deepseek-test-key",
        DEEPSEEK_BASE_URL: stub.baseUrl(),
        MODEL_FAST: "deepseek-chat-fast",
      }),
    );

    const result = await llm.complete(prompt);

    expect(result).toMatchObject({
      text: "deepseek answer",
      model: "deepseek",
      mode: "deepseek",
      tokensIn: 9,
      tokensOut: 4,
      cost: 0,
    });
    expect(stub.requests).toHaveLength(1);
    const req = stub.requests[0]!;
    expect(req.headers.authorization).toBe("Bearer deepseek-test-key");
    const body = expectChatRequest(req);
    expect(body.model).toBe("deepseek-chat-fast");
    expect(body.messages).toEqual([{ role: "user", content: prompt }]);
    expect(body.stream).toBe(true);
  });

  it("sends provider fallback models when MODEL_* env is unset", async () => {
    stub.setHandler((_req, res) => {
      sseText(res, { text: "fallback ok" });
    });
    const cases = [
      {
        expectedProvider: "openrouter",
        expectedModel: "openrouter/auto",
        llm: new OpenRouterLLM(
          env({
            OPENROUTER_API_KEY: "test-key",
            OPENROUTER_BASE_URL: stub.baseUrl(),
          }),
        ),
      },
      {
        expectedProvider: "deepseek",
        expectedModel: "deepseek-chat",
        llm: new DeepSeekLLM(
          env({
            DEEPSEEK_API_KEY: "deepseek-test-key",
            DEEPSEEK_BASE_URL: stub.baseUrl(),
          }),
        ),
      },
    ];

    for (const item of cases) {
      const result = await item.llm.complete("prompt");
      expect(result.model).toBe(item.expectedProvider);
      const req = stub.requests[stub.requests.length - 1]!;
      expect(expectChatRequest(req).model).toBe(item.expectedModel);
    }
    expect(stub.requests).toHaveLength(2);
  });

  it("routes createLLMPort provider selection through complete", async () => {
    stub.setHandler((_req, res) => {
      sseText(res, { text: "verdict" });
    });
    const llm = createLLMPort(
      env({
        LLM_PROVIDER: "openrouter",
        OPENROUTER_API_KEY: "test-key",
        OPENROUTER_BASE_URL: stub.baseUrl(),
        MODEL_JUDGE: "judge-model",
      }),
    );

    const result = await llm.complete("judge prompt");

    expect(result.mode).toBe("openrouter");
    expect(result.text).toBe("verdict");
    expect(stub.requests).toHaveLength(1);
    expect(expectChatRequest(stub.requests[0]!).model).toBe("judge-model");
  });

  it("retries a failed request once and returns the recovered completion", async () => {
    let attempts = 0;
    stub.setHandler((_req, res) => {
      attempts += 1;
      if (attempts === 1) {
        jsonError(res, 500, "temporary outage");
        return;
      }
      sseText(res, { text: "recovered" });
    });
    const llm = new OpenRouterLLM(
      env({
        OPENROUTER_API_KEY: "test-key",
        OPENROUTER_BASE_URL: stub.baseUrl(),
      }),
    );

    const result = await llm.complete("prompt");

    expect(result.text).toBe("recovered");
    expect(stub.requests).toHaveLength(2);
    for (const req of stub.requests) {
      expectChatRequest(req);
    }
  });

  it("fails after two attempts and redacts the API key from the error", async () => {
    const apiKey = "test-provider-secret-key";
    stub.setHandler((_req, res) => {
      jsonError(res, 401, `bad auth for ${apiKey}`);
    });
    const llm = new OpenRouterLLM(
      env({
        OPENROUTER_API_KEY: apiKey,
        OPENROUTER_BASE_URL: stub.baseUrl(),
      }),
    );

    let caught: unknown;
    try {
      await llm.complete("prompt");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toMatch(/^openrouter: completion request failed/);
    expect(message).toContain("[REDACTED]");
    expect(message).not.toContain(apiKey);
    expect(stub.requests).toHaveLength(2);
  });

  it("rejects a provider error stop reason after two attempts", async () => {
    stub.setHandler((_req, res) => {
      sseText(res, { text: "", finishReason: "content_filter" });
    });
    const llm = new OpenRouterLLM(
      env({
        OPENROUTER_API_KEY: "test-key",
        OPENROUTER_BASE_URL: stub.baseUrl(),
      }),
    );

    let caught: unknown;
    try {
      await llm.complete("prompt");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toMatch(/completion request failed/);
    expect(message).toMatch(/content_filter/);
    expect(stub.requests).toHaveLength(2);
  });

  it("rejects an empty text completion after two attempts", async () => {
    stub.setHandler((_req, res) => {
      sseText(res, { text: "" });
    });
    const llm = new OpenRouterLLM(
      env({
        OPENROUTER_API_KEY: "test-key",
        OPENROUTER_BASE_URL: stub.baseUrl(),
      }),
    );

    let caught: unknown;
    try {
      await llm.complete("prompt");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/no text content/);
    expect(stub.requests).toHaveLength(2);
  });
});
