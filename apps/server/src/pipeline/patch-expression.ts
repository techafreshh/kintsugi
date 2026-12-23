/**
 * Deterministic expression repair (issues #96/#475): rewrites missing `$json`
 * property references to fields observed on the incoming item and, for
 * expression/property failures, guards unresolved property chains with
 * optional chaining. Pure: no I/O or framework imports, and the input node
 * is only read.
 */
import type { PatchOp } from "@kintsugi/core";

export interface ExpressionPatchTarget {
  name: string;
  entry: Record<string, unknown>;
}

const MAX_DEPTH = 12;
const MAX_ARRAY_ENTRIES = 200;
const MAX_LEAVES = 40;
const MAX_OPS = 4;
const MATCH_THRESHOLD = 0.5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectJsonRecordFields(
  value: unknown,
  out: Set<string>,
  depth: number,
): void {
  if (depth > MAX_DEPTH || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, MAX_ARRAY_ENTRIES)) {
      collectJsonRecordFields(entry, out, depth + 1);
    }
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === "json" && isRecord(child)) {
      for (const field of Object.keys(child)) out.add(field);
    }
    collectJsonRecordFields(child, out, depth + 1);
  }
}

function collectInputRecordFields(
  input: unknown,
  out: Set<string>,
): void {
  if (Array.isArray(input)) {
    for (const entry of input.slice(0, MAX_ARRAY_ENTRIES)) {
      collectInputRecordFields(entry, out);
    }
    return;
  }
  if (!isRecord(input)) return;
  if (isRecord(input.json)) {
    for (const field of Object.keys(input.json)) out.add(field);
    return;
  }
  for (const field of Object.keys(input)) out.add(field);
}

function collectNamedInputFields(
  value: unknown,
  out: Set<string>,
  depth: number,
): void {
  if (depth > MAX_DEPTH || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, MAX_ARRAY_ENTRIES)) {
      collectNamedInputFields(entry, out, depth + 1);
    }
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === "input") collectInputRecordFields(child, out);
    collectNamedInputFields(child, out, depth + 1);
  }
}

function looksLikeExecutionEnvelope(record: Record<string, unknown>): boolean {
  if (isRecord(record.data) && (record.data.resultData !== undefined || record.data.runData !== undefined)) {
    return true;
  }
  return ["resultData", "runData", "workflowData", "workflow", "credentials", "executionStatus"].some(
    (key) => Object.hasOwn(record, key),
  );
}

function collectBareItemFields(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, MAX_ARRAY_ENTRIES)) {
      if (isRecord(entry) && !looksLikeExecutionEnvelope(entry)) {
        for (const field of Object.keys(entry)) out.add(field);
      }
    }
    return;
  }
  if (!isRecord(value) || looksLikeExecutionEnvelope(value)) return;
  for (const field of Object.keys(value)) out.add(field);
}

/**
 * Incoming item fields come from execution `json` records; only when none are
 * present do we fall back to an `input` record or a bare item record. The
 * Error Trigger payload envelope is never consulted.
 */
function observedFields(execution: unknown): string[] {
  const fields = new Set<string>();
  collectJsonRecordFields(execution, fields, 0);
  if (fields.size === 0) collectNamedInputFields(execution, fields, 0);
  if (fields.size === 0) collectBareItemFields(execution, fields);
  return [...fields];
}

interface StringLeaf {
  segments: string[];
  value: string;
}

function findStringLeaves(
  value: unknown,
  segments: string[],
  out: StringLeaf[],
  depth: number,
): void {
  if (depth > MAX_DEPTH || out.length >= MAX_LEAVES) return;
  if (typeof value === "string") {
    out.push({ segments, value });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      findStringLeaves(entry, [...segments, String(index)], out, depth + 1);
    });
    return;
  }
  if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (key === "" || key.includes(".")) continue;
      findStringLeaves(child, [...segments, key], out, depth + 1);
    }
  }
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function tokensOf(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token !== "");
}

function editDistance(a: string, b: string): number {
  const cols = b.length + 1;
  let previous = Array.from({ length: cols }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current.push(
        Math.min(
          (current[j - 1] ?? 0) + 1,
          (previous[j] ?? 0) + 1,
          (previous[j - 1] ?? 0) + cost,
        ),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? Math.max(a.length, b.length);
}

function isTokenSubset(candidate: string, oldField: string): boolean {
  const leftTokens = new Set(tokensOf(oldField));
  const rightTokens = new Set(tokensOf(candidate));
  return rightTokens.size > 0 && [...rightTokens].every((token) => leftTokens.has(token));
}

function fieldMatchScore(oldField: string, candidate: string): number {
  const left = normalizeToken(oldField);
  const right = normalizeToken(candidate);
  if (left === "" || right === "") return 0;
  if (left === right) return 1;
  const leftTokens = new Set(tokensOf(oldField));
  const rightTokens = new Set(tokensOf(candidate));
  let shared = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) shared += 1;
  }
  const union = new Set([...leftTokens, ...rightTokens]).size;
  const tokenOverlap = union === 0 ? 0 : shared / union;
  const containment =
    left.includes(right) || right.includes(left)
      ? Math.max(
          MATCH_THRESHOLD,
          Math.min(left.length, right.length) / Math.max(left.length, right.length),
        )
      : 0;
  const similarity =
    1 - editDistance(left, right) / Math.max(left.length, right.length);
  const score = Math.max(tokenOverlap, containment, similarity);
  let addsToken = false;
  for (const token of rightTokens) {
    if (!leftTokens.has(token)) addsToken = true;
  }
  if (!addsToken || shared !== leftTokens.size) return score;
  return score * (rightTokens.size === 0 ? 0 : shared / rightTokens.size);
}

function pickReplacementField(
  oldField: string,
  observed: readonly string[],
  allowSingleCandidate: boolean,
): string | null {
  const candidates = observed.filter((field) => field !== oldField);
  if (candidates.length === 0) return null;
  if (allowSingleCandidate && candidates.length === 1) return candidates[0] ?? null;
  let best: { field: string; score: number } | null = null;
  let bestSubset: { field: string; score: number } | null = null;
  for (const field of candidates) {
    const score = fieldMatchScore(oldField, field);
    if (score < MATCH_THRESHOLD) continue;
    if (isTokenSubset(field, oldField)) {
      if (bestSubset === null || score > bestSubset.score) {
        bestSubset = { field, score };
      }
    } else if (best === null || score > best.score) {
      best = { field, score };
    }
  }
  return bestSubset?.field ?? best?.field ?? null;
}

const JSON_CHAIN_PATTERN =
  /\$json((?:(?:\?\.|\.)[A-Za-z_$][A-Za-z0-9_$]*|(?:\?\.)?\[(?:'[^']*'|"[^"]*"|[0-9]+)\])+)/g;

interface ChainSegment {
  raw: string;
  optional: boolean;
  kind: "dot" | "bracket";
  field: string | null;
  quote: "'" | '"' | null;
}

function parseChainSegments(text: string): ChainSegment[] | null {
  const segments: ChainSegment[] = [];
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    const optionalDot = /^\?\.([A-Za-z_$][A-Za-z0-9_$]*)/.exec(rest);
    if (optionalDot !== null) {
      const field = optionalDot[1] as string;
      segments.push({
        raw: optionalDot[0],
        optional: true,
        kind: "dot",
        field,
        quote: null,
      });
      index += optionalDot[0].length;
      continue;
    }
    const dot = /^\.([A-Za-z_$][A-Za-z0-9_$]*)/.exec(rest);
    if (dot !== null) {
      segments.push({
        raw: dot[0],
        optional: false,
        kind: "dot",
        field: dot[1] as string,
        quote: null,
      });
      index += dot[0].length;
      continue;
    }
    const bracket = /^(\?\.)?\[(?:'([^']*)'|"([^"]*)"|([0-9]+))\]/.exec(rest);
    if (bracket !== null) {
      const single = bracket[2];
      const double = bracket[3];
      const numeric = bracket[4];
      const field =
        single !== undefined
          ? single
          : double !== undefined
            ? double
            : numeric ?? null;
      segments.push({
        raw: bracket[0],
        optional: bracket[1] !== undefined,
        kind: "bracket",
        field: numeric !== undefined ? null : field,
        quote: single !== undefined ? "'" : double !== undefined ? '"' : null,
      });
      index += bracket[0].length;
      continue;
    }
    return null;
  }
  return segments;
}

function formatSegment(
  kind: "dot" | "bracket",
  quote: "'" | '"' | null,
  field: string,
): string {
  if (kind === "dot" && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(field)) {
    return `.${field}`;
  }
  const delimiter = quote === '"' ? '"' : "'";
  const escaped = field.replaceAll("\\", "\\\\").replaceAll(delimiter, `\\${delimiter}`);
  return `[${delimiter}${escaped}${delimiter}]`;
}

function guardSegment(segment: ChainSegment): string {
  if (segment.optional) return segment.raw;
  return segment.kind === "dot" ? `?${segment.raw}` : `?.${segment.raw}`;
}

function rewriteChain(
  chain: string,
  observed: readonly string[],
  guard: boolean,
): string | null {
  const segments = parseChainSegments(chain);
  if (segments === null || segments.length === 0) return null;
  if (segments.some((segment) => segment.optional)) return null;
  const first = segments[0];
  if (first === undefined) return null;
  if (first.field === null) {
    return guard ? `$json${segments.map(guardSegment).join("")}` : null;
  }
  if (observed.includes(first.field)) {
    if (segments.length === 1 || !guard) return null;
    return `$json${first.raw}${segments.slice(1).map(guardSegment).join("")}`;
  }
  const replacement = pickReplacementField(first.field, observed, !guard);
  if (replacement !== null) {
    const firstAccess = formatSegment(first.kind, first.quote, replacement);
    const rest = segments
      .slice(1)
      .map((segment) => segment.raw)
      .join("");
    return `$json${firstAccess}${rest}`;
  }
  if (!guard) return null;
  return `$json${segments.map(guardSegment).join("")}`;
}

function rewriteExpression(
  expression: string,
  observed: readonly string[],
  guard: boolean,
): string | null {
  let changed = false;
  const next = expression.replace(
    JSON_CHAIN_PATTERN,
    (match: string, chain: string) => {
      const rewritten = rewriteChain(chain, observed, guard);
      if (rewritten === null) return match;
      changed = true;
      return rewritten;
    },
  );
  return changed ? next : null;
}

/**
 * Minimal `set_expression` ops for one affected node: observed-field rewrites
 * for field-mapping failures, plus optional-chain guarding for expression/
 * property failures. Returns `[]` when no leaf changes.
 */
export function deriveExpressionFixOps(
  node: ExpressionPatchTarget,
  execution: unknown,
  guard: boolean,
): PatchOp[] {
  const observed = observedFields(execution);
  const leaves: StringLeaf[] = [];
  findStringLeaves(node.entry.parameters, ["parameters"], leaves, 0);
  const ops: PatchOp[] = [];
  for (const leaf of leaves) {
    if (!leaf.value.includes("$json")) continue;
    const rewritten = rewriteExpression(leaf.value, observed, guard);
    if (rewritten === null) continue;
    ops.push({
      op: "set_expression",
      path: ["nodes", node.name, ...leaf.segments].join("."),
      value: rewritten,
    });
    if (ops.length >= MAX_OPS) break;
  }
  return ops;
}
