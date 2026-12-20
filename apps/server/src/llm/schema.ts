/**
 * Diagnosis verdict schema (issue #95): strict zod contract for the model
 * JSON output plus a never-throws parser that strips one markdown fence and
 * reports validation failures as trace error strings.
 */
import { z } from "zod";

export const evidencePointerSchema = z
  .object({
    kind: z.string().min(1),
    node: z.string().nullable(),
    path: z.string(),
    quote: z.string(),
  })
  .strict();

export const diagnosisVerdictSchema = z
  .object({
    failure_class: z.string().min(1),
    root_cause: z.string().min(1),
    affected_nodes: z.array(z.string()),
    confidence: z.number().min(0).max(1),
    evidence: z.array(evidencePointerSchema),
    recommended_fix: z.string(),
    complex: z.boolean(),
  })
  .strict();

export type DiagnosisVerdict = z.infer<typeof diagnosisVerdictSchema>;

export type DiagnosisVerdictParseResult =
  | { ok: true; verdict: DiagnosisVerdict }
  | { ok: false; error: string };

/** Strip one enclosing markdown code fence (` ``` ` or ` ```json `) when present. */
export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  const firstNewline = trimmed.indexOf("\n");
  if (firstNewline === -1) return trimmed;
  let inner = trimmed.slice(firstNewline + 1);
  const lastFence = inner.lastIndexOf("```");
  if (lastFence !== -1) inner = inner.slice(0, lastFence);
  return inner.trim();
}

function formatIssues(issues: Array<{ path: PropertyKey[]; message: string }>): string {
  const parts = issues.slice(0, 4).map((issue) => {
    const path = issue.path.map((segment) => String(segment)).join(".") || "(root)";
    return `${path}: ${issue.message}`;
  });
  return parts.length > 0 ? parts.join("; ") : "schema validation failed";
}

/** Parse and validate raw completion text; never throws. */
export function parseDiagnosisVerdict(text: string): DiagnosisVerdictParseResult {
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, error: "invalid_json: empty response" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(text));
  } catch (error) {
    const message = error instanceof Error ? error.message : "parse failure";
    return { ok: false, error: `invalid_json: ${message}` };
  }
  const result = diagnosisVerdictSchema.safeParse(parsed);
  if (!result.success) {
    return { ok: false, error: `invalid_schema: ${formatIssues(result.error.issues)}` };
  }
  return { ok: true, verdict: result.data };
}
