/**
 * Deterministic mock LLM for v2 diagnosis (issue #95): selected when
 * `KINTSUGI_MOCK_LLM` is enabled. Returns raw JSON completion text matching
 * the diagnosis schema, picking evidence pointers already present in the
 * prompt's data boundary, or controlled invalid output for scenario tests.
 */
import type {
  LLMPort,
  LlmCompletionResult,
  LlmMode,
} from "./port.js";

export type MockScenario = "valid" | "invalid-json" | "missing-root-cause";

type UnknownRecord = Record<string, unknown>;

const TRUTHY_VALUES = new Set(["1", "true", "yes", "on", "mock", "stub"]);
const OFF_VALUES = new Set(["0", "false", "off", "no", "disabled"]);

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function firstNonBlank(env: NodeJS.ProcessEnv, keys: readonly string[]): string {
  for (const key of keys) {
    const value = trimmed(env[key]);
    if (value !== "") return value;
  }
  return "";
}

const VALID_SCENARIO_TOKENS = new Set([
  "valid",
  "schema-drift",
  "transient-429",
  "human-broke-it",
]);
const INVALID_JSON_TOKENS = new Set([
  "invalid-json",
  "malformed-json",
  "bad-json",
  "not-json",
  "parse-error",
]);
const MISSING_ROOT_TOKENS = new Set(["missing-root", "missing-root-cause"]);

/** True when KINTSUGI_MOCK_LLM enables the mock (explicit truthy or known scenario). */
export function isMockLLMEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = trimmed(env.KINTSUGI_MOCK_LLM).toLowerCase();
  if (raw === "") return false;
  if (TRUTHY_VALUES.has(raw)) return true;
  return isKnownMockScenarioToken(raw);
}

function normalizeScenarioToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-")
    .replace(/-+/g, "-");
}

/** True only for explicit recognized scenario names (never arbitrary text). */
export function isKnownMockScenarioToken(raw: string): boolean {
  const token = normalizeScenarioToken(raw);
  return (
    VALID_SCENARIO_TOKENS.has(token) ||
    INVALID_JSON_TOKENS.has(token) ||
    MISSING_ROOT_TOKENS.has(token)
  );
}

/** Normalizes scenario aliases; unknown tokens fall back to the valid fixture. */
export function normalizeMockScenario(raw: string): MockScenario {
  const token = normalizeScenarioToken(raw);
  if (token === "") return "valid";
  if (
    token === "invalid-json" ||
    token === "malformed-json" ||
    token === "bad-json" ||
    token === "not-json" ||
    token === "parse-error" ||
    token.includes("invalid") ||
    token.includes("malformed")
  ) {
    if (token.includes("root") || token.includes("schema") || token.includes("missing")) {
      if (token.includes("root")) return "missing-root-cause";
    }
    return "invalid-json";
  }
  if (
    token === "missing-root" ||
    token === "missing-root-cause" ||
    (token.includes("missing") && token.includes("root"))
  ) {
    return "missing-root-cause";
  }
  return "valid";
}

/** Resolves the active mock scenario from any supported env alias. */
export function resolveMockScenario(env: NodeJS.ProcessEnv = process.env): MockScenario {
  const explicit = firstNonBlank(env, [
    "MOCK_LLM_SCENARIO",
    "KINTSUGI_MOCK_LLM_SCENARIO",
    "LLM_MOCK_SCENARIO",
    "KINTSUGI_MOCK_SCENARIO",
  ]);
  if (explicit !== "") return normalizeMockScenario(explicit);
  const enableToken = trimmed(env.KINTSUGI_MOCK_LLM);
  if (enableToken === "") return "valid";
  const normalized = enableToken.toLowerCase();
  if (TRUTHY_VALUES.has(normalized) || OFF_VALUES.has(normalized)) return "valid";
  return normalizeMockScenario(enableToken);
}

/** Optional raw response override used by tests to shape exact model text. */
export function resolveMockRawOverride(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = firstNonBlank(env, [
    "MOCK_LLM_RESPONSE",
    "KINTSUGI_MOCK_LLM_RESPONSE",
    "LLM_MOCK_RESPONSE",
    "MOCK_LLM_RAW_RESPONSE",
  ]);
  return raw === "" ? null : raw;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Extracts the JSON payload inside the prompt's single data boundary. */
export function extractPromptData(prompt: string): UnknownRecord | null {
  if (typeof prompt !== "string") return null;
  const start = prompt.indexOf("<data>");
  if (start === -1) return null;
  const contentStart = start + "<data>".length;
  const end = prompt.indexOf("</data>", contentStart);
  if (end === -1) return null;
  const inner = prompt.slice(contentStart, end).trim();
  try {
    const parsed: unknown = JSON.parse(inner);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function pointerCandidates(data: UnknownRecord | null): UnknownRecord[] {
  if (data === null) return [];
  const raw = data.evidence_candidates;
  if (!Array.isArray(raw)) return [];
  const result: UnknownRecord[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (typeof entry.kind !== "string" || typeof entry.path !== "string" || typeof entry.quote !== "string") {
      continue;
    }
    result.push({
      kind: entry.kind,
      node: typeof entry.node === "string" ? entry.node : null,
      path: entry.path,
      quote: entry.quote,
    });
    if (result.length >= 2) break;
  }
  return result;
}

function failingNodeName(data: UnknownRecord | null): string | null {
  if (data === null) return null;
  const failing = data.failing_node;
  if (isRecord(failing) && typeof failing.name === "string" && failing.name.trim() !== "") {
    return failing.name;
  }
  const workflow = data.workflow;
  if (isRecord(workflow) && isRecord(workflow.failingNode)) {
    const name = workflow.failingNode.name;
    if (typeof name === "string" && name.trim() !== "") return name;
  }
  return null;
}

function validFixture(prompt: string): unknown {
  const data = extractPromptData(prompt);
  const node = failingNodeName(data);
  return {
    failure_class: "complex_failure",
    root_cause: "Mock LLM diagnosis: the failure requires model analysis beyond deterministic rules.",
    affected_nodes: node === null ? [] : [node],
    confidence: 0.72,
    evidence: pointerCandidates(data),
    recommended_fix:
      "Review the failing node input and output, then correct the upstream data mapping or connection.",
    complex: true,
  };
}

function missingRootCauseFixture(prompt: string): unknown {
  const fixture = validFixture(prompt) as UnknownRecord;
  delete fixture.root_cause;
  return fixture;
}

function invalidJsonText(): string {
  return '{"failure_class": "complex_failure", "root_cause":';
}

export class MockLLM implements LLMPort {
  readonly name = "mock";
  readonly mode: LlmMode = "mock";

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  resolveScenario(): MockScenario {
    return resolveMockScenario(this.env);
  }

  async complete(prompt: string): Promise<LlmCompletionResult> {
    const override = resolveMockRawOverride(this.env);
    const scenario = this.resolveScenario();
    let text: string;
    if (override !== null) {
      text = override;
    } else if (scenario === "invalid-json") {
      text = invalidJsonText();
    } else if (scenario === "missing-root-cause") {
      text = JSON.stringify(missingRootCauseFixture(prompt));
    } else {
      text = JSON.stringify(validFixture(prompt));
    }
    const input = typeof prompt === "string" ? prompt : "";
    return {
      text,
      model: this.name,
      mode: this.mode,
      tokensIn: Math.max(1, Math.ceil(input.length / 4)),
      tokensOut: Math.max(1, Math.ceil(text.length / 4)),
      cost: 0,
    };
  }
}
