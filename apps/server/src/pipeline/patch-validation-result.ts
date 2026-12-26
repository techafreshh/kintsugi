/**
 * Canonical patch validation record (issue #517): pure builder from a ready
 * plan, tolerant normalizer for stored/string/boolean shapes, and resolver
 * that derives a valid record for legacy patch rows without a stored result.
 * No I/O, framework, or SQL imports.
 */
import { isRecord, stringArray } from "./patch-rules.js";

export const PATCH_VALIDATION_CHECKS = [
  "allowlisted_ops", "affected_node_scope", "path_resolution", "exact_diff",
] as const;

export type PatchValidationCheckName = (typeof PATCH_VALIDATION_CHECKS)[number];

export interface PatchValidationCheck {
  name: string;
  passed: boolean;
  ok: boolean;
  detail: string | null;
}

export interface PatchValidationRecord {
  valid: boolean;
  ok: boolean;
  passed: boolean;
  status: "valid" | "invalid";
  result: "valid" | "invalid";
  reason: string | null;
  error: string | null;
  errors: string[];
  checks: PatchValidationCheck[];
  passed_checks: string[];
  failed_checks: string[];
  risk_level: string | null;
  changed_nodes: string[];
  changed_line_count: number;
  op_count: number;
  validated_at: string | null;
}

export interface PatchValidationPlanInput {
  ops?: unknown;
  affectedNodes?: readonly string[] | null;
  changedNodes?: readonly string[] | null;
  changedLineCount?: number | null;
  riskLevel?: string | null;
}

export interface PatchValidationFailureInput {
  reason?: string | null;
  error?: string | null;
  errors?: readonly string[] | null;
  riskLevel?: string | null;
  affectedNodes?: readonly string[] | null;
  changedNodes?: readonly string[] | null;
  changedLineCount?: number | null;
  opCount?: number | null;
  validatedAt?: string | null;
}

const VALID_TOKENS = new Set(["valid", "ok", "passed", "pass", "success", "succeeded", "true"]);
const INVALID_TOKENS = new Set([
  "invalid", "refused", "rejected", "failed", "fail", "failure", "error", "errored", "false",
]);
const EXACT_DIFF_REASONS = new Set([
  "node_set_changed", "top_level_change", "empty_diff", "out_of_scope_diff",
  "multiple_nodes_changed", "unexplained_change", "unapplied_op",
  "exact_diff_mismatch", "empty_patch",
]);

type UnknownRecord = Record<string, unknown>;

interface CheckCounts {
  opCount: number;
  affectedCount: number;
  changedLineCount: number;
}

interface PatchMetadata {
  counts: CheckCounts;
  riskLevel: string | null;
  changedNodes: string[];
  changedLineCount: number;
  opCount: number;
  validatedAt: string | null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function firstString(record: UnknownRecord, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = text(record[key]);
    if (value !== null) return value;
  }
  return null;
}

function firstRaw(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) return record[key];
  }
  return undefined;
}

function nonNegativeInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.round(value));
  if (typeof value === "string" && value.trim() !== "") {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return Math.max(0, Math.round(numeric));
  }
  return null;
}

function boolFromToken(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1 ? true : value === 0 ? false : null;
  if (typeof value !== "string") return null;
  const token = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (VALID_TOKENS.has(token)) return true;
  if (INVALID_TOKENS.has(token)) return false;
  return null;
}

function firstBool(record: UnknownRecord, keys: readonly string[]): boolean | null {
  for (const key of keys) {
    if (!Object.hasOwn(record, key)) continue;
    const parsed = boolFromToken(record[key]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function normalizeRisk(value: unknown): string | null {
  const raw = text(value);
  return raw === null ? null : raw.toLowerCase();
}

function uniqueStrings(values: readonly string[]): string[] {
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed !== "" && !result.includes(trimmed)) result.push(trimmed);
  }
  return result;
}

function defaultCheckDetail(name: string, counts: CheckCounts): string {
  switch (name) {
    case "allowlisted_ops":
      return `${counts.opCount} allowlisted op${counts.opCount === 1 ? "" : "s"}`;
    case "affected_node_scope":
      return `${counts.affectedCount} affected node${counts.affectedCount === 1 ? "" : "s"}`;
    case "path_resolution":
      return "All op paths resolve";
    case "exact_diff":
      return `${counts.changedLineCount} changed line${counts.changedLineCount === 1 ? "" : "s"}`;
    default:
      return "";
  }
}

function makeCheck(name: string, passed: boolean, detail: string | null): PatchValidationCheck {
  return { name, passed, ok: passed, detail };
}

function buildChecks(
  valid: boolean,
  counts: CheckCounts,
  failedCheck?: string | null,
  failedDetail?: string | null,
): PatchValidationCheck[] {
  return PATCH_VALIDATION_CHECKS.map((name) => {
    const passed = valid
      ? true
      : failedCheck === undefined || failedCheck === null
        ? false
        : failedCheck !== name;
    const detail = passed ? defaultCheckDetail(name, counts) : (failedDetail ?? "Check failed");
    return makeCheck(name, passed, detail === "" ? null : detail);
  });
}

function makeRecord(input: {
  valid: boolean;
  reason?: string | null;
  error?: string | null;
  errors?: readonly string[] | null;
  checks: PatchValidationCheck[];
  metadata: PatchMetadata;
}): PatchValidationRecord {
  const reason = text(input.reason);
  const error = text(input.error);
  const explicitErrors = uniqueStrings(input.errors ?? []);
  const fallbackError = !input.valid && reason !== null && error === null && explicitErrors.length === 0
    ? [reason]
    : [];
  const status = input.valid ? "valid" : "invalid";
  return {
    valid: input.valid,
    ok: input.valid,
    passed: input.valid,
    status,
    result: status,
    reason,
    error,
    errors: uniqueStrings([...explicitErrors, ...(error === null ? [] : [error]), ...fallbackError]),
    checks: input.checks,
    passed_checks: input.checks.filter((c) => c.passed).map((c) => c.name),
    failed_checks: input.checks.filter((c) => !c.passed).map((c) => c.name),
    risk_level: input.metadata.riskLevel,
    changed_nodes: input.metadata.changedNodes,
    changed_line_count: input.metadata.changedLineCount,
    op_count: input.metadata.opCount,
    validated_at: input.metadata.validatedAt,
  };
}

function metadataFrom(records: readonly UnknownRecord[]): PatchMetadata {
  let riskLevel: string | null = null;
  let changedNodes: string[] = [];
  let changedLineCount: number | null = null;
  let opCount: number | null = null;
  let validatedAt: string | null = null;
  for (const record of records) {
    riskLevel ??= normalizeRisk(firstRaw(record, ["risk_level", "riskLevel", "risk"]));
    if (changedNodes.length === 0) {
      const rawNodes = firstRaw(record, ["changed_nodes", "changedNodes", "affected_nodes", "affectedNodes"]);
      if (Array.isArray(rawNodes)) changedNodes = stringArray(rawNodes);
    }
    changedLineCount ??= nonNegativeInt(firstRaw(record, ["changed_line_count", "changedLineCount"]));
    if (opCount === null) {
      opCount = nonNegativeInt(firstRaw(record, ["op_count", "ops_count", "opCount", "opsCount"]))
        ?? (Array.isArray(record.ops) ? record.ops.length : null);
    }
    validatedAt ??= firstString(record, ["validated_at", "validatedAt", "checked_at", "checkedAt"]);
  }
  if (changedLineCount === null) {
    const diff = records.map((r) => r.diff).find((entry): entry is UnknownRecord => isRecord(entry));
    if (diff !== undefined && Array.isArray(diff.changed)) changedLineCount = diff.changed.length;
  }
  const lineCount = changedLineCount ?? 0;
  const resolvedOpCount = opCount ?? 0;
  return {
    counts: { opCount: resolvedOpCount, affectedCount: changedNodes.length, changedLineCount: lineCount },
    riskLevel,
    changedNodes,
    changedLineCount: lineCount,
    opCount: resolvedOpCount,
    validatedAt,
  };
}

function failedCheckForReason(reason: string | null): string | null {
  if (reason === null) return null;
  if (reason === "no_affected_nodes" || reason === "out_of_scope") return "affected_node_scope";
  if (reason === "unknown_path" || reason === "invalid_workflow") return "path_resolution";
  if (EXACT_DIFF_REASONS.has(reason)) return "exact_diff";
  return "allowlisted_ops";
}

/** Builds a valid canonical record from a ready patch plan. */
export function buildPatchValidationResult(
  plan: PatchValidationPlanInput,
  options: { validatedAt?: string | null } = {},
): PatchValidationRecord {
  const opCount = Array.isArray(plan.ops) ? plan.ops.length : 0;
  const affectedCount = Array.isArray(plan.affectedNodes) ? plan.affectedNodes.length : 0;
  const changedLineCount = nonNegativeInt(plan.changedLineCount) ?? 0;
  const metadata: PatchMetadata = {
    counts: { opCount, affectedCount, changedLineCount },
    riskLevel: normalizeRisk(plan.riskLevel),
    changedNodes: stringArray(plan.changedNodes ?? []),
    changedLineCount,
    opCount,
    validatedAt: text(options.validatedAt),
  };
  return makeRecord({ valid: true, checks: buildChecks(true, metadata.counts), metadata });
}

/** Builds an invalid canonical record for refused or rejected plans. */
export function buildPatchValidationFailure(
  input: PatchValidationFailureInput,
): PatchValidationRecord {
  const opCount = nonNegativeInt(input.opCount) ?? 0;
  const affectedCount = Array.isArray(input.affectedNodes) ? input.affectedNodes.length : 0;
  const changedLineCount = nonNegativeInt(input.changedLineCount) ?? 0;
  const metadata: PatchMetadata = {
    counts: { opCount, affectedCount, changedLineCount },
    riskLevel: normalizeRisk(input.riskLevel),
    changedNodes: stringArray(input.changedNodes ?? []),
    changedLineCount,
    opCount,
    validatedAt: text(input.validatedAt),
  };
  const reason = text(input.reason);
  return makeRecord({
    valid: false,
    reason,
    error: input.error ?? null,
    errors: input.errors ?? null,
    checks: buildChecks(false, metadata.counts, failedCheckForReason(reason), text(input.error) ?? reason),
    metadata,
  });
}

function parseProvidedChecks(value: unknown): PatchValidationCheck[] {
  const parsed: PatchValidationCheck[] = [];
  const push = (rawName: unknown, passed: boolean, detail: unknown): void => {
    const name = text(rawName);
    if (name === null || parsed.some((check) => check.name === name)) return;
    parsed.push(makeCheck(name, passed, text(detail)));
  };
  const passedFrom = (entry: UnknownRecord): boolean => {
    const explicit = firstBool(entry, ["passed", "ok", "valid", "success"]);
    if (explicit !== null) return explicit;
    const failed = boolFromToken(entry.failed);
    if (failed !== null) return !failed;
    return boolFromToken(firstRaw(entry, ["status", "result"])) ?? false;
  };
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      const fallbackName = PATCH_VALIDATION_CHECKS[index] ?? `check_${index + 1}`;
      if (isRecord(entry)) {
        push(
          firstString(entry, ["name", "id", "check", "key"]) ?? fallbackName,
          passedFrom(entry),
          firstRaw(entry, ["detail", "message", "error", "reason"]),
        );
      } else {
        push(fallbackName, boolFromToken(entry) ?? false, null);
      }
    });
  } else if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) {
      const passed = isRecord(entry) ? passedFrom(entry) : (boolFromToken(entry) ?? false);
      push(key, passed, isRecord(entry) ? firstRaw(entry, ["detail", "message", "error", "reason"]) : null);
    }
  }
  return parsed;
}

function errorFields(record: UnknownRecord): { error: string | null; errors: string[] } {
  const raw = firstRaw(record, ["error", "message"]);
  const error = typeof raw === "string"
    ? text(raw)
    : isRecord(raw)
      ? firstString(raw, ["message", "error", "detail", "reason"])
      : null;
  const list = firstRaw(record, ["errors", "issues"]);
  const errors = Array.isArray(list)
    ? uniqueStrings(list.map((entry) => {
        if (typeof entry === "string") return entry;
        if (isRecord(entry)) return firstString(entry, ["message", "error", "detail", "reason"]) ?? "";
        return "";
      }))
    : [];
  return { error, errors };
}

/**
 * Tolerantly normalizes a stored validation value (object/string/boolean or
 * aliases) into the canonical record. Never throws.
 */
export function normalizePatchValidationResult(
  value: unknown,
  fallback?: PatchValidationRecord | null,
): PatchValidationRecord {
  const fallbackMetadata: PatchMetadata = fallback == null
    ? {
        counts: { opCount: 0, affectedCount: 0, changedLineCount: 0 },
        riskLevel: null,
        changedNodes: [],
        changedLineCount: 0,
        opCount: 0,
        validatedAt: null,
      }
    : {
        counts: {
          opCount: fallback.op_count,
          affectedCount: fallback.changed_nodes.length,
          changedLineCount: fallback.changed_line_count,
        },
        riskLevel: fallback.risk_level,
        changedNodes: fallback.changed_nodes,
        changedLineCount: fallback.changed_line_count,
        opCount: fallback.op_count,
        validatedAt: fallback.validated_at,
      };
  if (typeof value === "boolean" || typeof value === "string") {
    const token = boolFromToken(value);
    const raw = typeof value === "string" ? value.trim() : "";
    const valid = token !== null ? token : raw === "" ? (fallback?.valid ?? true) : false;
    return makeRecord({
      valid,
      error: token === null && raw !== "" ? raw : null,
      checks: buildChecks(valid, fallbackMetadata.counts),
      metadata: fallbackMetadata,
    });
  }
  if (!isRecord(value)) {
    return fallback ?? makeRecord({
      valid: true,
      checks: buildChecks(true, fallbackMetadata.counts),
      metadata: fallbackMetadata,
    });
  }

  const metadata = fallback == null ? metadataFrom([value]) : fallbackMetadata;
  const providedChecks = parseProvidedChecks(firstRaw(value, ["checks", "results"]));
  const explicit = firstBool(value, ["valid", "ok", "passed"])
    ?? boolFromToken(firstRaw(value, ["status", "result", "outcome"]));
  const { error, errors } = errorFields(value);
  let valid = explicit;
  if (valid === null) {
    if (providedChecks.some((check) => !check.passed)) valid = false;
    else if (error !== null || errors.length > 0) valid = false;
    else valid = fallback?.valid ?? true;
  }

  const rawNodes = firstRaw(value, ["changed_nodes", "changedNodes", "affected_nodes", "affectedNodes"]);
  const changedNodes = Array.isArray(rawNodes) ? stringArray(rawNodes) : metadata.changedNodes;
  const changedLineCount = nonNegativeInt(firstRaw(value, ["changed_line_count", "changedLineCount"]))
    ?? metadata.changedLineCount;
  const opCount = nonNegativeInt(firstRaw(value, ["op_count", "ops_count", "opCount", "opsCount"]))
    ?? (Array.isArray(value.ops) ? value.ops.length : null)
    ?? metadata.opCount;
  const rawRisk = firstRaw(value, ["risk_level", "riskLevel", "risk"]);
  const resolvedMetadata: PatchMetadata = {
    counts: { opCount, affectedCount: changedNodes.length, changedLineCount },
    riskLevel: rawRisk === undefined ? metadata.riskLevel : normalizeRisk(rawRisk),
    changedNodes,
    changedLineCount,
    opCount,
    validatedAt: firstString(value, ["validated_at", "validatedAt", "checked_at", "checkedAt"])
      ?? metadata.validatedAt,
  };
  const checks = [...providedChecks];
  for (const name of PATCH_VALIDATION_CHECKS) {
    if (checks.some((check) => check.name === name)) continue;
    checks.push(makeCheck(name, valid, defaultCheckDetail(name, resolvedMetadata.counts) || null));
  }
  return makeRecord({
    valid,
    reason: firstString(value, ["reason", "refusal_reason", "refusalReason"]),
    error,
    errors,
    checks,
    metadata: resolvedMetadata,
  });
}

/**
 * Resolves the validation record from a stored rich patch JSON, preferring an
 * explicit `validation_result`/`validation` value and deriving a valid record
 * from ops/diff/risk metadata for legacy rows.
 */
export function resolvePatchValidationResult(richPatch: unknown): PatchValidationRecord {
  const rich = isRecord(richPatch) ? richPatch : {};
  const metadata = metadataFrom([rich]);
  const derived = makeRecord({ valid: true, checks: buildChecks(true, metadata.counts), metadata });
  for (const key of ["validation_result", "validation"]) {
    if (!Object.hasOwn(rich, key)) continue;
    const candidate = rich[key];
    if (candidate !== undefined && candidate !== null) {
      return normalizePatchValidationResult(candidate, derived);
    }
  }
  return derived;
}
