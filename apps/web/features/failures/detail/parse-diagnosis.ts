/**
 * Tolerant diagnosis and evidence pointer normalization for failure detail and
 * approval payloads. Accepts snake_case/camelCase aliases and evidence fallbacks.
 */
import type {
  FailureDetailDiagnosis,
  FailureDetailEvidence,
} from "./types.js";
import {
  finiteNumber,
  firstRaw,
  firstString,
  isRecord,
  nonEmptyString,
  stringArray,
} from "@/features/failures/detail/parse-values";

function parseEvidencePointer(value: unknown): FailureDetailEvidence | null {
  if (!isRecord(value)) return null;
  const node = firstString(value, ["node", "node_name", "nodeName"]);
  const path = nonEmptyString(firstRaw(value, ["path", "leaf_path", "leafPath"])) ?? "";
  const quote =
    nonEmptyString(firstRaw(value, ["quote", "text", "excerpt", "value"])) ?? "";
  if (node === null && path === "" && quote === "") return null;
  return {
    kind: firstString(value, ["kind"]) ?? "evidence",
    node,
    path,
    quote,
  };
}

export function parseDiagnosis(value: unknown): FailureDetailDiagnosis | null {
  if (!isRecord(value)) return null;
  const primary = firstRaw(value, ["evidence"]);
  const fallback = firstRaw(value, ["evidence_pointers", "evidencePointers"]);
  const evidenceSource =
    Array.isArray(primary) && primary.length > 0
      ? primary
      : Array.isArray(fallback)
        ? fallback
        : primary;
  const evidence: FailureDetailEvidence[] = [];
  if (Array.isArray(evidenceSource)) {
    for (const entry of evidenceSource) {
      const parsed = parseEvidencePointer(entry);
      if (parsed !== null) evidence.push(parsed);
    }
  }
  const confidence = finiteNumber(firstRaw(value, ["confidence"]));
  return {
    failureClass: firstString(value, ["failure_class", "failureClass", "class"]),
    summary: firstString(value, ["summary"]),
    rootCause: firstString(value, ["root_cause", "rootCause"]),
    confidence,
    ruleHits: stringArray(firstRaw(value, ["rule_hits", "ruleHits"])),
    evidence,
    model: firstString(value, ["model"]),
    mode: firstString(value, ["mode"]),
    affectedNodes: stringArray(
      firstRaw(value, ["affected_nodes", "affectedNodes", "nodes"]),
    ),
    recommendedFix: firstString(value, [
      "recommended_fix",
      "recommendedFix",
      "fix",
    ]),
  };
}
