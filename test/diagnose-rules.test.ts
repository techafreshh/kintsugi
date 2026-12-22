import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DIAGNOSIS_RULES,
  buildEvidence,
  buildEvidencePointers,
  collectDiagnosisEvidence,
  evaluateDiagnosisRules,
  evaluateRules,
} from "../apps/server/src/pipeline/index.js";

const migrationSql = readFileSync(
  "apps/server/migrations/0009_diagnosis_rules.sql",
  "utf8",
);

function expectPointerShape(pointer: Record<string, unknown>): void {
  expect(Object.keys(pointer).sort()).toEqual(["kind", "node", "path", "quote"]);
  expect(typeof pointer.kind).toBe("string");
  expect(typeof pointer.path).toBe("string");
  expect(String(pointer.path).length).toBeGreaterThan(0);
  expect(typeof pointer.quote).toBe("string");
}

describe("diagnosis rules migration and isolation contracts", () => {
  it("adds rule_hits, root_cause, and evidence columns idempotently", () => {
    expect(migrationSql).toMatch(
      /ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS rule_hits jsonb NOT NULL DEFAULT '\[\]'::jsonb;/i,
    );
    expect(migrationSql).toMatch(
      /ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS root_cause text;/i,
    );
    expect(migrationSql).toMatch(
      /ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '\[\]'::jsonb;/i,
    );
    expect(migrationSql).not.toMatch(/CREATE TABLE/i);
    expect(migrationSql).not.toMatch(/ROW LEVEL SECURITY/i);
  });

  it("keeps the rule and evidence path free of LLM, prompt, and patch imports", () => {
    const files = [
      "apps/server/src/pipeline/evidence.ts",
      "apps/server/src/pipeline/evidence-collect.ts",
      "apps/server/src/pipeline/evidence-signals.ts",
      "apps/server/src/pipeline/diagnose-rules.ts",
      "apps/server/src/pipeline/diagnose.ts",
    ];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/from\s+["'][^"']*(?:\/llm\/|prompts|patch)/i);
      expect(source, file).not.toMatch(/LLMPort|submit_verdict/);
    }
  });

  it("exports unique rule ids covering the deterministic classes", () => {
    const ids = DIAGNOSIS_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      "http_401",
      "http_403",
      "http_429",
      "http_422",
      "expression_error",
      "property_error",
      "missing_data",
      "empty_output",
      "node_code_heuristic",
      "node_if_heuristic",
      "node_set_heuristic",
      "node_merge_heuristic",
      "node_http_network",
    ]) {
      expect(ids, id).toContain(id);
    }
    for (const rule of DIAGNOSIS_RULES) {
      expect(rule.recommendedFix.trim().length, rule.id).toBeGreaterThan(0);
    }
  });
});

describe("deterministic diagnosis rules", () => {
  it("classifies HTTP 401 at node Map as credential_or_permission with http_401", () => {
    const result = evaluateDiagnosisRules({
      node: "Map",
      statusCode: 401,
      body: { error: "Unauthorized" },
    });
    expect(result).toMatchObject({
      failure_class: "credential_or_permission",
      failureClass: "credential_or_permission",
      conclusive: true,
      confidence: expect.any(Number),
    });
    expect(result.rule_hits).toContain("http_401");
    expect(result.ruleHits).toEqual(result.rule_hits);
    expect(result.root_cause).toContain("401");
    expect(result.rootCause).toBe(result.root_cause);
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
    expect(result.affected_nodes).toEqual(["Map"]);
    expect(result.affectedNodes).toEqual(result.affected_nodes);
    expect(result.recommended_fix).toEqual(expect.stringMatching(/credential|token|API key/i));
    expect(result.recommendedFix).toBe(result.recommended_fix);
    expect(result.evidence.length).toBeGreaterThan(0);
    for (const pointer of result.evidence) expectPointerShape(pointer as unknown as Record<string, unknown>);
  });

  it("classifies HTTP 403 as credential_or_permission", () => {
    const result = evaluateRules({
      node: "Map",
      statusCode: 403,
      body: "Forbidden",
    });
    expect(result.failure_class).toBe("credential_or_permission");
    expect(result.rule_hits).toContain("http_403");
    expect(result.conclusive).toBe(true);
  });

  it("classifies HTTP 429 as rate_limit with http_429", () => {
    const result = evaluateDiagnosisRules({
      node: "Map",
      statusCode: 429,
      body: { message: "Too Many Requests" },
    });
    expect(result.failure_class).toBe("rate_limit");
    expect(result.rule_hits).toContain("http_429");
    expect(result.conclusive).toBe(true);
    expect(result.affected_nodes).toEqual(["Map"]);
    expect(result.affectedNodes).toEqual(["Map"]);
    expect(result.recommended_fix).toEqual(expect.stringMatching(/retry|backoff/i));
    expect(result.recommendedFix).toBe(result.recommended_fix);
  });

  it("recognizes HTTP statuses from execution error text and runData", () => {
    const result = evaluateDiagnosisRules({
      execution: {
        id: "exec-1",
        data: {
          resultData: {
            lastNodeExecuted: "Map",
            runData: {
              Map: [
                {
                  executionStatus: "error",
                  error: { message: "Request failed with status code 429" },
                  data: { main: [[{ json: { status: 429 } }]] },
                },
              ],
            },
          },
        },
      },
    });
    expect(result.failure_class).toBe("rate_limit");
    expect(result.rule_hits).toContain("http_429");
    expect(result.evidence[0]?.node).toBe("Map");
  });

  it("classifies HTTP 422 with a node_output evidence pointer and 422 quote", () => {
    const result = evaluateDiagnosisRules({
      node: "Map",
      statusCode: 422,
      body: { error: "Unprocessable Entity", detail: "field email invalid" },
    });
    expect(result.failure_class).toBe("field_mapping_or_schema");
    expect(result.rule_hits).toContain("http_422");
    expect(result.conclusive).toBe(true);
    const pointer = result.evidence.find(
      (entry) => entry.kind === "node_output" && entry.node === "Map",
    );
    expect(pointer).toBeDefined();
    expectPointerShape(pointer as unknown as Record<string, unknown>);
    expect(pointer?.path).toContain("body");
    expect(pointer?.quote).toContain("422");
    expect(pointer?.quote).toContain("field email invalid");
  });

  it("extracts a 422 pointer from an n8n runData response body", () => {
    const fixture = {
      execution: {
        id: "exec-422",
        data: {
          resultData: {
            runData: {
              Map: [
                {
                  executionStatus: "error",
                  error: { message: "Request failed with status code 422" },
                  data: {
                    main: [
                      [
                        {
                          json: {
                            statusCode: 422,
                            body: { error: "schema validation failed" },
                          },
                        },
                      ],
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    };
    const result = evaluateDiagnosisRules(fixture);
    expect(result.failure_class).toBe("field_mapping_or_schema");
    expect(result.rule_hits).toContain("http_422");
    const pointer = result.evidence.find(
      (entry) => entry.kind === "node_output" && entry.node === "Map",
    );
    expect(pointer).toBeDefined();
    expect(pointer?.quote).toContain("422");
    expect(pointer?.quote).toContain("schema validation failed");
    expect(pointer?.path).toContain("runData");
    const pointers = buildEvidencePointers(fixture);
    expect(pointers).toEqual(expect.arrayContaining([pointer]));
    expect(buildEvidence(fixture)).toEqual(pointers);
  });

  it("classifies expression, property, missing-data, and empty-output fixtures", () => {
    const expression = evaluateDiagnosisRules({
      node: "Map",
      error: "Invalid expression: unexpected token '}' in expression",
    });
    expect(expression.failure_class).toBe("expression_error");
    expect(expression.rule_hits).toContain("expression_error");

    const property = evaluateDiagnosisRules({
      node: "Map",
      error: "Cannot read properties of undefined (reading 'email')",
    });
    expect(property.failure_class).toBe("expression_error");
    expect(property.rule_hits).toContain("property_error");

    const missing = evaluateDiagnosisRules({
      node: "Map",
      error: "Missing required field 'email' in payload",
    });
    expect(missing.failure_class).toBe("missing_data");
    expect(missing.rule_hits).toContain("missing_data");

    const empty = evaluateDiagnosisRules({
      timeline: [
        {
          name: "Map",
          type: "n8n-nodes-base.set",
          status: "success",
          items_in: 2,
          items_out: 0,
          error_message: null,
        },
      ],
    });
    expect(empty.failure_class).toBe("missing_data");
    expect(empty.rule_hits).toContain("empty_output");
  });

  it("applies node-type heuristics for set, code, if/switch, merge, and network errors", () => {
    const setNode = evaluateDiagnosisRules({
      node: "Map",
      nodeType: "n8n-nodes-base.set",
      error: "node execution failed",
    });
    expect(setNode.failure_class).toBe("field_mapping_or_schema");
    expect(setNode.rule_hits).toContain("node_set_heuristic");

    const codeNode = evaluateDiagnosisRules({
      node: "Transform",
      nodeType: "n8n-nodes-base.code",
      error: "node execution failed",
    });
    expect(codeNode.failure_class).toBe("expression_error");
    expect(codeNode.rule_hits).toContain("node_code_heuristic");

    const ifNode = evaluateDiagnosisRules({
      node: "Branch",
      nodeType: "n8n-nodes-base.if",
      error: "node execution failed",
    });
    expect(ifNode.failure_class).toBe("expression_error");
    expect(ifNode.rule_hits).toContain("node_if_heuristic");

    const mergeNode = evaluateDiagnosisRules({
      node: "Join",
      nodeType: "n8n-nodes-base.merge",
      error: "node execution failed",
    });
    expect(mergeNode.failure_class).toBe("missing_data");
    expect(mergeNode.rule_hits).toContain("node_merge_heuristic");

    const network = evaluateDiagnosisRules({
      node: "HTTP Request",
      nodeType: "n8n-nodes-base.httpRequest",
      error: "connect ECONNREFUSED 127.0.0.1:443",
    });
    expect(network.failure_class).toBe("network_error");
    expect(network.rule_hits).toContain("node_http_network");
    expect(network.conclusive).toBe(true);
    expect(network.affected_nodes).toEqual(["HTTP Request"]);
    expect(network.recommended_fix).toEqual(expect.stringMatching(/upstream|endpoint|connection/i));
  });

  it("derives affected nodes in deterministic first-seen order without duplicates", () => {
    const fixture = {
      execution: {
        data: {
          resultData: {
            runData: {
              "Set First": [
                {
                  executionStatus: "error",
                  nodeType: "n8n-nodes-base.set",
                  error: { message: "node execution failed" },
                },
              ],
              "Set Second": [
                {
                  executionStatus: "error",
                  nodeType: "n8n-nodes-base.set",
                  error: { message: "node execution failed" },
                },
              ],
            },
          },
        },
      },
    };
    const result = evaluateDiagnosisRules(fixture);
    expect(result.rule_hits).toContain("node_set_heuristic");
    expect(result.affected_nodes).toEqual(["Set First", "Set Second"]);
    expect(result.affectedNodes).toEqual(result.affected_nodes);
    expect(evaluateDiagnosisRules(fixture)).toEqual(result);
  });

  it("stays inconclusive for generic fetch failures and malformed input without throwing", () => {
    const inconclusive = evaluateDiagnosisRules({
      timeline: [
        {
          name: "HTTP Request",
          type: "n8n-nodes-base.httpRequest",
          status: "error",
          items_in: 0,
          items_out: 2,
          error_message: "fetch failed",
        },
      ],
      errorMessage: "fetch failed",
    });
    expect(inconclusive).toMatchObject({
      failure_class: null,
      root_cause: null,
      confidence: 0,
      rule_hits: [],
      conclusive: false,
      failureClass: null,
      rootCause: null,
      ruleHits: [],
    });
    expect(inconclusive.affected_nodes).toEqual([]);
    expect(inconclusive.affectedNodes).toEqual([]);
    expect(inconclusive.recommended_fix).toBeNull();
    expect(inconclusive.recommendedFix).toBeNull();

    for (const malformed of [null, undefined, 42, "plain failure", [], {}, { payload: {} }]) {
      expect(() => evaluateDiagnosisRules(malformed)).not.toThrow();
      expect(() => buildEvidencePointers(malformed)).not.toThrow();
      expect(() => collectDiagnosisEvidence(malformed)).not.toThrow();
      const result = evaluateDiagnosisRules(malformed);
      expect(result.conclusive).toBe(false);
      expect(result.affected_nodes).toEqual([]);
      expect(result.affectedNodes).toEqual([]);
      expect(result.recommended_fix).toBeNull();
      expect(result.recommendedFix).toBeNull();
    }
  });

  it("ignores harmless node output text when the error itself is generic", () => {
    const fixture = (json: Record<string, unknown>) => ({
      execution: {
        data: {
          resultData: {
            lastNodeExecuted: "Map",
            runData: {
              Map: [
                {
                  executionStatus: "error",
                  error: { message: "fetch failed" },
                  data: { main: [[{ json }]] },
                },
              ],
            },
          },
        },
      },
    });
    for (const output of [
      { note: "field is required" },
      { text: "syntax error in docs" },
    ]) {
      const result = evaluateDiagnosisRules(fixture(output));
      expect(result).toMatchObject({
        failure_class: null,
        rule_hits: [],
        confidence: 0,
        conclusive: false,
      });
      expect(result.evidence.some((pointer) =>
        pointer.quote.includes(Object.values(output)[0] as string),
      )).toBe(false);
    }
  });

  it("keeps a successful Set node with a message output non-failing on a generic error", () => {
    const base = {
      execution: {
        workflowData: { nodes: [{ name: "Set", type: "n8n-nodes-base.set" }] },
        data: {
          resultData: {
            lastNodeExecuted: "Set",
            runData: {
              Set: [
                {
                  executionStatus: "success",
                  data: { main: [[{ json: { message: "hello world" } }]] },
                },
              ],
            },
          },
        },
      },
    };
    for (const genericError of [
      { payload: { message: "fetch failed" } },
      { payload: { error: "fetch failed" } },
      { errorMessage: "fetch failed" },
    ]) {
      const result = evaluateDiagnosisRules({ ...base, ...genericError });
      expect(result).toMatchObject({
        failure_class: null,
        rule_hits: [],
        confidence: 0,
        conclusive: false,
      });
    }
  });

  it("ignores status and body error keys on a successful node when the real error is generic", () => {
    const fixture = (json: Record<string, unknown>) => ({
      execution: {
        workflowData: { nodes: [{ name: "Set", type: "n8n-nodes-base.set" }] },
        data: {
          resultData: {
            lastNodeExecuted: "Set",
            runData: {
              Set: [
                {
                  executionStatus: "success",
                  data: { main: [[{ json }]] },
                },
              ],
            },
          },
        },
      },
      errorMessage: "fetch failed",
    });
    for (const output of [
      { status: 401, body: { error: "Missing required field" } },
      { statusCode: 429, response: { message: "Too Many Requests" } },
      { message: "Request failed with status code 403" },
    ]) {
      const result = evaluateDiagnosisRules(fixture(output));
      expect(result).toMatchObject({
        failure_class: null,
        root_cause: null,
        confidence: 0,
        rule_hits: [],
        conclusive: false,
      });
      const serialized = JSON.stringify(result.evidence);
      expect(serialized).not.toContain("401");
      expect(serialized).not.toContain("403");
      expect(serialized).not.toContain("Missing required field");
      expect(serialized).not.toContain("Too Many Requests");
    }
  });

  it("scrubs secret values from rule and collected evidence quotes while preserving classification", () => {
    const secret = "instance-secret-key-1234567890abcdef";
    const fixture = {
      node: "Map",
      statusCode: 401,
      api_key: secret,
      body: { error: "Unauthorized", detail: `rejected key ${secret}` },
    };
    const result = evaluateDiagnosisRules(fixture);
    expect(result.failure_class).toBe("credential_or_permission");
    expect(result.rule_hits).toContain("http_401");
    for (const evidence of [result.evidence, buildEvidencePointers(fixture)]) {
      const serialized = JSON.stringify(evidence);
      expect(serialized).toContain("[REDACTED]");
      expect(serialized).not.toContain(secret);
    }
  });

  it("orders rule hits deterministically with highest confidence first", () => {
    const result = evaluateDiagnosisRules({
      node: "Map",
      statusCode: 422,
      body: { error: "Missing required field 'email'" },
    });
    expect(result.failure_class).toBe("field_mapping_or_schema");
    expect(result.rule_hits[0]).toBe("http_422");
    expect(result.rule_hits).toContain("missing_data");
    expect(evaluateDiagnosisRules({
      node: "Map",
      statusCode: 422,
      body: { error: "Missing required field 'email'" },
    })).toEqual(result);
  });
});
