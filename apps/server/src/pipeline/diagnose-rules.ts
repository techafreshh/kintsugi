/**
 * Deterministic diagnosis rules (issue #94): framework-, SQL-, and
 * model-free rule definitions and evaluator. Conclusive rule hits classify
 * common n8n failures (HTTP auth/rate/schema, expression/property, missing
 * data, and node-type heuristics) with exact evidence pointers. No LLM,
 * prompt, patch, or I/O imports belong in this module.
 */
import { collectSecretValues } from "../security/secrets.js";
import {
  collectDiagnosisEvidence,
  normalizeEvidenceQuote,
  scrubEvidencePointers,
  type CollectedDiagnosisEvidence,
  type EvidencePointer,
  type NodeEvidence,
} from "./evidence.js";

export const CONCLUSIVE_CONFIDENCE = 0.7;

export interface DiagnosisRuleContext {
  collection: CollectedDiagnosisEvidence;
  text: string;
  input: unknown;
}

export interface DiagnosisRuleDefinition {
  id: string;
  failureClass: string;
  rootCause: string;
  recommendedFix: string;
  confidence: number;
  evaluate: (context: DiagnosisRuleContext) => EvidencePointer[] | null;
}

export interface RuleDiagnosisResult {
  failure_class: string | null;
  root_cause: string | null;
  confidence: number;
  rule_hits: string[];
  evidence: EvidencePointer[];
  conclusive: boolean;
  affected_nodes: string[];
  recommended_fix: string | null;
  failureClass: string | null;
  rootCause: string | null;
  ruleHits: string[];
  evidencePointers: EvidencePointer[];
  affectedNodes: string[];
  recommendedFix: string | null;
}

const PROPERTY_PATTERNS = [
  /cannot read propert(?:y|ies)/i,
  /properties of (?:undefined|null)/i,
  /undefined is not (?:an object|a function)/i,
  /null is not (?:an object|a function)/i,
  /is not defined\b/i,
  /is undefined\b/i,
  /property .* not found/i,
  /no property named/i,
  /cannot destructure property/i,
  /cannot access .* of (?:undefined|null)/i,
  /referenced node .* does not exist/i,
  /node .* doesn't exist/i,
];

const EXPRESSION_PATTERNS = [
  /expression error/i,
  /error evaluating expression/i,
  /invalid expression/i,
  /expression is invalid/i,
  /expression .* cannot be evaluated/i,
  /could not evaluate expression/i,
  /failed to evaluate expression/i,
  /unexpected token/i,
  /unexpected identifier/i,
  /syntax error/i,
  /cannot parse expression/i,
  /is not a function/i,
  /referenceerror/i,
  /typeerror/i,
  /json\.parse/i,
];

const MISSING_DATA_PATTERNS = [
  /missing required/i,
  /missing field/i,
  /missing data/i,
  /missing value/i,
  /missing parameter/i,
  /required (?:field|parameter|property|value|data)/i,
  /(?:field|parameter|property|value) is required/i,
  /is required\b/i,
  /no data\b/i,
  /data is missing/i,
  /field is missing/i,
  /null value/i,
  /cannot be null/i,
  /undefined data/i,
  /no rows?\b/i,
  /empty dataset/i,
];

const EMPTY_OUTPUT_PATTERNS = [
  /empty output/i,
  /empty response/i,
  /empty result/i,
  /no output\b/i,
  /no items?\b/i,
  /returned nothing/i,
  /produced 0 items/i,
  /output is empty/i,
];

const NETWORK_PATTERNS = [
  /\b(?:econnrefused|econnreset|etimedout|enotfound|eai_again|epipe|ehostunreach|enetunreach|ehostdown|econnaborted)\b/i,
  /socket hang up/i,
  /network is unreachable/i,
  /tls handshake/i,
  /self[- ]signed certificate/i,
  /certificate has expired/i,
];

function matchesAny(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

function pointerForText(
  collection: CollectedDiagnosisEvidence,
  predicate: (text: string) => boolean,
): EvidencePointer[] | null {
  for (const entry of collection.textEntries) {
    if (!entry.errorContext) continue;
    if (!predicate(entry.text)) continue;
    return [
      {
        kind: "node_error",
        node: entry.node,
        path: entry.path === "" ? "fixture" : entry.path,
        quote: normalizeEvidenceQuote(entry.text),
      },
    ];
  }
  for (const node of collection.nodes) {
    if (node.errorMessage === null || !predicate(node.errorMessage)) continue;
    return [
      {
        kind: "node_error",
        node: node.name,
        path: node.path,
        quote: normalizeEvidenceQuote(node.errorMessage),
      },
    ];
  }
  return null;
}

function nodePointer(node: NodeEvidence, kind = "node_error"): EvidencePointer {
  return {
    kind,
    node: node.name,
    path: node.path,
    quote: normalizeEvidenceQuote(
      node.errorMessage ?? `Node ${node.name} (${node.type ?? "unknown"}) failed`,
    ),
  };
}

function failingNodes(collection: CollectedDiagnosisEvidence): NodeEvidence[] {
  return collection.nodes.filter((node) => node.isError);
}

function nodeTypeMatches(node: NodeEvidence, kind: string): boolean {
  const type = (node.type ?? "").toLowerCase();
  if (type === "") return false;
  switch (kind) {
    case "set":
      return (
        type === "set" ||
        type.endsWith(".set") ||
        type.includes(".set.") ||
        type.includes("editfields")
      );
    case "code":
      return (
        type === "code" ||
        type.endsWith(".code") ||
        type.includes(".code.") ||
        type.endsWith(".function") ||
        type.includes("functionitem")
      );
    case "if":
      return (
        type === "if" ||
        type === "switch" ||
        type.endsWith(".if") ||
        type.includes(".if.") ||
        type.endsWith(".switch") ||
        type.includes(".switch.") ||
        type.endsWith(".filter")
      );
    case "merge":
      return (
        type === "merge" ||
        type.endsWith(".merge") ||
        type.includes(".merge.")
      );
    case "http":
      return (
        type.includes("httprequest") ||
        type.includes("http_request") ||
        type.endsWith(".http")
      );
    default:
      return false;
  }
}

function httpRule(
  id: string,
  code: number,
  failureClass: string,
  rootCause: string,
  recommendedFix: string,
  confidence: number,
): DiagnosisRuleDefinition {
  return {
    id,
    failureClass,
    rootCause,
    recommendedFix,
    confidence,
    evaluate: ({ collection }) => {
      const matches = collection.http.filter((entry) => entry.code === code);
      if (matches.length === 0) return null;
      return matches.slice(0, 2).map((entry) => entry.pointer);
    },
  };
}

function textRule(
  id: string,
  failureClass: string,
  rootCause: string,
  recommendedFix: string,
  confidence: number,
  patterns: readonly RegExp[],
): DiagnosisRuleDefinition {
  return {
    id,
    failureClass,
    rootCause,
    recommendedFix,
    confidence,
    evaluate: ({ collection, text }) => {
      if (!matchesAny(text, patterns)) return null;
      return pointerForText(collection, (value) => matchesAny(value, patterns)) ?? [];
    },
  };
}

function nodeTypeRule(
  id: string,
  failureClass: string,
  rootCause: string,
  recommendedFix: string,
  confidence: number,
  kind: string,
): DiagnosisRuleDefinition {
  return {
    id,
    failureClass,
    rootCause,
    recommendedFix,
    confidence,
    evaluate: ({ collection }) => {
      const nodes = failingNodes(collection).filter((node) =>
        nodeTypeMatches(node, kind),
      );
      if (nodes.length === 0) return null;
      return nodes.slice(0, 2).map((node) => nodePointer(node));
    },
  };
}

/** Ordered deterministic rule table; order breaks equal-confidence ties. */
export const DIAGNOSIS_RULES: readonly DiagnosisRuleDefinition[] = [
  httpRule(
    "http_401",
    401,
    "credential_or_permission",
    "HTTP 401 Unauthorized: upstream rejected credentials or API key",
    "Verify the upstream API key or token, refresh expired credentials, and attach the valid credential to the failing HTTP Request node.",
    0.96,
  ),
  httpRule(
    "http_403",
    403,
    "credential_or_permission",
    "HTTP 403 Forbidden: missing permission or scope for the upstream request",
    "Grant the missing permission or scope to the upstream credential, then rerun the failing HTTP Request node.",
    0.96,
  ),
  httpRule(
    "http_429",
    429,
    "rate_limit",
    "HTTP 429 Too Many Requests: rate limited; retry with backoff",
    "Reduce request volume and enable bounded retry with backoff on the failing HTTP Request node.",
    0.95,
  ),
  httpRule(
    "http_422",
    422,
    "field_mapping_or_schema",
    "HTTP 422 Unprocessable Entity: request payload does not match upstream field mapping or schema",
    "Align the request payload fields with the upstream schema and required field mapping before retrying.",
    0.92,
  ),
  textRule(
    "property_error",
    "expression_error",
    "Property or reference error: an expression read a missing or undefined property",
    "Guard the expression against missing or undefined properties and reference fields that exist on the incoming item.",
    0.87,
    PROPERTY_PATTERNS,
  ),
  textRule(
    "expression_error",
    "expression_error",
    "Expression evaluation failed: invalid expression or syntax error in node parameters",
    "Fix the invalid expression or syntax in the failing node and verify referred fields and functions exist.",
    0.86,
    EXPRESSION_PATTERNS,
  ),
  textRule(
    "missing_data",
    "missing_data",
    "Missing or empty data: required input data or field was not present",
    "Ensure the required input field or data exists upstream and map it into the failing node before execution.",
    0.84,
    MISSING_DATA_PATTERNS,
  ),
  {
    id: "empty_output",
    failureClass: "missing_data",
    rootCause: "Empty node output: upstream returned zero items for the next node",
    recommendedFix:
      "Check the upstream filter or query that produced zero items and provide fallback data for the next node.",
    confidence: 0.82,
    evaluate: ({ collection, text }) => {
      const nodes = collection.nodes.filter((node) => node.isEmptyOutput);
      const matched = nodes.length > 0 || matchesAny(text, EMPTY_OUTPUT_PATTERNS);
      if (!matched) return null;
      const pointers: EvidencePointer[] = nodes
        .slice(0, 2)
        .map((node) => nodePointer(node, "node_output"));
      if (pointers.length === 0) {
        return (
          pointerForText(collection, (value) =>
            matchesAny(value, EMPTY_OUTPUT_PATTERNS),
          ) ?? []
        );
      }
      return pointers;
    },
  },
  {
    id: "node_http_network",
    failureClass: "network_error",
    rootCause: "Network connection failure to an upstream HTTP endpoint",
    recommendedFix:
      "Check upstream endpoint availability, DNS, and TLS settings, then retry the HTTP connection.",
    confidence: 0.88,
    evaluate: ({ collection, text }) => {
      if (!matchesAny(text, NETWORK_PATTERNS)) return null;
      return pointerForText(collection, (value) => matchesAny(value, NETWORK_PATTERNS)) ?? [];
    },
  },
  nodeTypeRule(
    "node_code_heuristic",
    "expression_error",
    "Code node failure: custom code threw a runtime or syntax error",
    "Fix the runtime or syntax error in the Code node, guard missing fields, and handle errors explicitly.",
    0.82,
    "code",
  ),
  nodeTypeRule(
    "node_if_heuristic",
    "expression_error",
    "IF/Switch condition failure: branch condition could not be evaluated",
    "Fix the IF/Switch condition so it compares existing fields with valid expressions.",
    0.81,
    "if",
  ),
  nodeTypeRule(
    "node_set_heuristic",
    "field_mapping_or_schema",
    "Set node mapping failure: configured field mappings do not match incoming data",
    "Align the Set node field mappings with the incoming item fields and required output schema.",
    0.8,
    "set",
  ),
  nodeTypeRule(
    "node_merge_heuristic",
    "missing_data",
    "Merge node failure: inputs were missing or mismatched for the merge mode",
    "Verify every Merge node input runs and supplies matching data for the configured merge mode.",
    0.8,
    "merge",
  ),
];

export type EvaluationInput = Record<string, unknown> | unknown;

function combinedText(collection: CollectedDiagnosisEvidence, input: unknown): string {
  const parts: string[] = [...collection.texts];
  for (const node of collection.nodes) {
    if (node.errorMessage !== null) parts.push(node.errorMessage);
  }
  if (typeof input === "string") parts.push(input);
  else if (typeof input === "object" && input !== null && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    if (typeof record.errorMessage === "string") parts.push(record.errorMessage);
    if (typeof record.error_message === "string") parts.push(record.error_message);
  }
  return parts.join("\n").toLowerCase();
}

function dedupePointers(pointers: readonly EvidencePointer[]): EvidencePointer[] {
  const result: EvidencePointer[] = [];
  const seen = new Set<string>();
  for (const pointer of pointers) {
    const normalized: EvidencePointer = {
      kind: pointer.kind,
      node: pointer.node,
      path: pointer.path === "" ? "fixture" : pointer.path,
      quote: normalizeEvidenceQuote(pointer.quote),
    };
    const key = `${normalized.kind}|${normalized.node ?? ""}|${normalized.path}|${normalized.quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

function deriveAffectedNodes(
  evidence: readonly EvidencePointer[],
  collection: CollectedDiagnosisEvidence,
): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const add = (value: string | null): void => {
    if (value === null || value.trim() === "" || seen.has(value)) return;
    seen.add(value);
    names.push(value);
  };
  for (const pointer of evidence) add(pointer.node);
  if (names.length > 0) return names;
  for (const node of failingNodes(collection)) add(node.name);
  return names;
}

interface MatchedRule {
  rule: DiagnosisRuleDefinition;
  index: number;
  evidence: EvidencePointer[];
}

/**
 * Evaluates every deterministic rule against any fixture shape, returning
 * both snake_case and camelCase result fields. Never throws.
 */
export function evaluateDiagnosisRules(input: EvaluationInput): RuleDiagnosisResult {
  try {
    const collection = collectDiagnosisEvidence(input);
    const secrets = collectSecretValues(input);
    const context: DiagnosisRuleContext = {
      collection,
      text: combinedText(collection, input),
      input,
    };
    const matched: MatchedRule[] = [];
    DIAGNOSIS_RULES.forEach((rule, index) => {
      try {
        const evidence = rule.evaluate(context);
        if (evidence !== null) matched.push({ rule, index, evidence });
      } catch {
        // A malformed fixture never aborts the rule pass.
      }
    });
    matched.sort((left, right) => {
      if (right.rule.confidence !== left.rule.confidence) {
        return right.rule.confidence - left.rule.confidence;
      }
      return left.index - right.index;
    });
    const hitIds: string[] = [];
    for (const entry of matched) {
      if (!hitIds.includes(entry.rule.id)) hitIds.push(entry.rule.id);
    }
    const selected = matched[0];
    if (selected === undefined) {
      const evidence = scrubEvidencePointers(
        dedupePointers(collection.pointers),
        secrets,
      );
      return {
        failure_class: null,
        root_cause: null,
        confidence: 0,
        rule_hits: [],
        evidence,
        conclusive: false,
        affected_nodes: [],
        recommended_fix: null,
        failureClass: null,
        rootCause: null,
        ruleHits: [],
        evidencePointers: evidence,
        affectedNodes: [],
        recommendedFix: null,
      };
    }
    const ruleEvidence = dedupePointers(
      matched.flatMap((entry) => entry.evidence),
    );
    const evidence = scrubEvidencePointers(
      ruleEvidence.length > 0 ? ruleEvidence : dedupePointers(collection.pointers),
      secrets,
    );
    const failureClass = selected.rule.failureClass;
    const rootCause = selected.rule.rootCause;
    const confidence = selected.rule.confidence;
    const conclusive = confidence >= CONCLUSIVE_CONFIDENCE;
    const affectedNodes = conclusive ? deriveAffectedNodes(evidence, collection) : [];
    const recommendedFix = conclusive ? selected.rule.recommendedFix : null;
    return {
      failure_class: failureClass,
      root_cause: rootCause,
      confidence,
      rule_hits: hitIds,
      evidence,
      conclusive,
      affected_nodes: affectedNodes,
      recommended_fix: recommendedFix,
      failureClass,
      rootCause,
      ruleHits: hitIds,
      evidencePointers: evidence,
      affectedNodes,
      recommendedFix,
    };
  } catch {
    return {
      failure_class: null,
      root_cause: null,
      confidence: 0,
      rule_hits: [],
      evidence: [],
      conclusive: false,
      affected_nodes: [],
      recommended_fix: null,
      failureClass: null,
      rootCause: null,
      ruleHits: [],
      evidencePointers: [],
      affectedNodes: [],
      recommendedFix: null,
    };
  }
}

/** Alias `evaluateRules` for fixture/evaluator discoverability. */
export const evaluateRules = evaluateDiagnosisRules;
