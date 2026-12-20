/**
 * Diagnosis row mapping shared by the failure detail reader (extracted from
 * repositories/failures.ts to keep that module under its line budget):
 * parses DB diagnosis columns, including the issue #95 model verdict fields.
 */
import type { EvidencePointer } from "../pipeline/evidence.js";
import type { FailureDiagnosis } from "../failures/index.js";

export const DIAGNOSIS_COLUMNS = `id, tenant_id, failure_id, failure_class,
  summary, root_cause, confidence, rule_hits, evidence, model, mode,
  affected_nodes, recommended_fix, complex, created_at`;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function parseJson(value: unknown, fallback: unknown = null): unknown {
  if (typeof value !== "string") {
    return value === undefined ? fallback : value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fallback;
  }
}

function parseStringArray(value: unknown): string[] {
  const parsed = parseJson(value, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((entry): entry is string => typeof entry === "string");
}

function parseEvidence(value: unknown): EvidencePointer[] {
  const parsed = parseJson(value, []);
  if (!Array.isArray(parsed)) return [];
  const pointers: EvidencePointer[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    pointers.push({
      kind: String(record.kind ?? "unknown"),
      node: nullableString(record.node),
      path: String(record.path ?? ""),
      quote: String(record.quote ?? ""),
    });
  }
  return pointers;
}

function parseBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.toLowerCase() === "true" || value === "t";
  return false;
}

export function mapDiagnosis(row: Record<string, unknown>): FailureDiagnosis {
  const rootCause = nullableString(row.root_cause);
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    failureId: nullableString(row.failure_id),
    failureClass: nullableString(row.failure_class),
    summary: nullableString(row.summary),
    confidence: toNullableNumber(row.confidence),
    createdAt: toIso(row.created_at),
    rootCause: rootCause ?? nullableString(row.summary),
    ruleHits: parseStringArray(row.rule_hits),
    evidence: parseEvidence(row.evidence),
    model: nullableString(row.model),
    mode: nullableString(row.mode),
    affectedNodes: parseStringArray(row.affected_nodes),
    recommendedFix: nullableString(row.recommended_fix),
    complex: parseBoolean(row.complex),
  };
}
