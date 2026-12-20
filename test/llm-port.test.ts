import { describe, expect, it } from "vitest";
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
