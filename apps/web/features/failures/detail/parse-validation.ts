/**
 * Tolerant patch validation normalization (issue #517): reads
 * `validation_result`/`validation` from API patch records, normalizes
 * object/string/boolean/alias shapes, and synthesizes a valid record with the
 * four standard checks for legacy payloads that predate validation metadata.
 * No React or transport imports.
 */
import {
  finiteNumber,
  firstString,
  isRecord,
  numberFrom,
  parseBool,
  stringArray,
  trimmedString,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import type {
  FailureDetailPatchValidation,
  FailureDetailPatchValidationCheck,
} from "./types.js";

const STANDARD_CHECKS = [
  "allowlisted_ops",
  "affected_node_scope",
  "path_resolution",
  "exact_diff",
] as const;

interface ValidationMetadata {
  riskLevel: string | null;
  changedNodes: string[];
  changedLineCount: number;
  opCount: number;
  validatedAt: string | null;
}

function validityToken(value: unknown): boolean | null {
  const parsed = parseBool(value);
  if (parsed !== null) return parsed;
  if (typeof value !== "string") return null;
  const token = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["valid", "ok", "passed", "pass", "success", "succeeded", "true"].includes(token)) {
    return true;
  }
  if (["invalid", "refused", "rejected", "failed", "fail", "failure", "error", "errored", "false"].includes(token)) {
    return false;
  }
  return null;
}

function firstValidity(
  record: UnknownRecord,
  keys: readonly string[],
): boolean | null {
  for (const key of keys) {
    if (!Object.hasOwn(record, key)) continue;
    const parsed = validityToken(record[key]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function uniqueStrings(values: readonly string[]): string[] {
  const result: string[] = [];
  for (const value of values) {
    const text = value.trim();
    if (text !== "" && !result.includes(text)) result.push(text);
  }
  return result;
}

function defaultCheckDetail(name: string, metadata: ValidationMetadata): string {
  switch (name) {
    case "allowlisted_ops":
      return `${metadata.opCount} allowlisted op${metadata.opCount === 1 ? "" : "s"}`;
    case "affected_node_scope":
      return `${metadata.changedNodes.length} affected node${metadata.changedNodes.length === 1 ? "" : "s"}`;
    case "path_resolution":
      return "All op paths resolve";
    case "exact_diff":
      return `${metadata.changedLineCount} changed line${metadata.changedLineCount === 1 ? "" : "s"}`;
    default:
      return "";
  }
}

function readMetadata(records: readonly UnknownRecord[]): ValidationMetadata {
  let risk: string | null = null;
  let changedNodes: string[] = [];
  let changedLineCount: number | null = null;
  let opCount: number | null = null;
  let validatedAt: string | null = null;
  let diffChanged: number | null = null;
  for (const record of records) {
    risk ??= firstString(record, ["risk_level", "riskLevel", "risk"]);
    if (changedNodes.length === 0) {
      for (const key of ["changed_nodes", "changedNodes", "affected_nodes", "affectedNodes"]) {
        const raw = record[key];
        if (Array.isArray(raw)) {
          changedNodes = stringArray(raw);
          break;
        }
      }
    }
    changedLineCount ??= numberFrom([record], ["changed_line_count", "changedLineCount"]);
    if (opCount === null && Array.isArray(record.ops)) opCount = record.ops.length;
    validatedAt ??= firstString(record, ["validated_at", "validatedAt", "checked_at", "checkedAt"]);
    if (diffChanged === null && isRecord(record.diff) && Array.isArray(record.diff.changed)) {
      diffChanged = record.diff.changed.length;
    }
  }
  return {
    riskLevel: risk === null ? null : risk.toLowerCase(),
    changedNodes,
    changedLineCount: changedLineCount ?? diffChanged ?? 0,
    opCount: opCount ?? 0,
    validatedAt,
  };
}

function parseChecks(value: unknown): FailureDetailPatchValidationCheck[] {
  const parsed: FailureDetailPatchValidationCheck[] = [];
  const push = (rawName: unknown, passed: boolean, detail: unknown): void => {
    const name = trimmedString(rawName);
    if (name === null || parsed.some((check) => check.name === name)) return;
    parsed.push({ name, passed, detail: trimmedString(detail) });
  };
  const passedFrom = (record: UnknownRecord): boolean => {
    const explicit = firstValidity(record, ["passed", "ok", "valid", "success"]);
    if (explicit !== null) return explicit;
    const failed = validityToken(record.failed);
    if (failed !== null) return !failed;
    return validityToken(record.status ?? record.result) ?? false;
  };
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      const fallbackName = STANDARD_CHECKS[index] ?? `check_${index + 1}`;
      if (isRecord(entry)) {
        push(
          firstString(entry, ["name", "id", "check", "key"]) ?? fallbackName,
          passedFrom(entry),
          entry.detail ?? entry.message ?? entry.error ?? entry.reason,
        );
      } else {
        push(fallbackName, validityToken(entry) ?? false, null);
      }
    });
  } else if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) {
      const passed = isRecord(entry)
        ? passedFrom(entry)
        : (validityToken(entry) ?? false);
      push(
        key,
        passed,
        isRecord(entry)
          ? (entry.detail ?? entry.message ?? entry.error ?? entry.reason)
          : null,
      );
    }
  }
  return parsed;
}

function errorFromRecord(record: UnknownRecord): string | null {
  const raw = record.error ?? record.message;
  if (typeof raw === "string") return trimmedString(raw);
  if (isRecord(raw)) {
    return firstString(raw, ["message", "error", "detail", "reason"]);
  }
  return null;
}

function errorsFromRecord(record: UnknownRecord): string[] {
  const raw = record.errors ?? record.issues;
  if (!Array.isArray(raw)) return [];
  return uniqueStrings(
    raw.map((entry) => {
      if (typeof entry === "string") return entry;
      if (isRecord(entry)) {
        return firstString(entry, ["message", "error", "detail", "reason"]) ?? "";
      }
      return "";
    }),
  );
}

function finishValidation(
  valid: boolean,
  fields: {
    reason: string | null;
    error: string | null;
    errors: string[];
    checks: FailureDetailPatchValidationCheck[];
    metadata: ValidationMetadata;
  },
): FailureDetailPatchValidation {
  const reason = trimmedString(fields.reason);
  const error = trimmedString(fields.error);
  const explicitErrors = uniqueStrings(fields.errors);
  const errors = uniqueStrings([
    ...explicitErrors,
    ...(error === null ? [] : [error]),
    ...(!valid && reason !== null && error === null && explicitErrors.length === 0
      ? [reason]
      : []),
  ]);
  const checks = [...fields.checks];
  for (const name of STANDARD_CHECKS) {
    if (checks.some((check) => check.name === name)) continue;
    checks.push({
      name,
      passed: valid,
      detail: valid
        ? defaultCheckDetail(name, fields.metadata)
        : "Check failed",
    });
  }
  return {
    valid,
    status: valid ? "valid" : "invalid",
    reason,
    error,
    errors,
    checks,
    riskLevel: fields.metadata.riskLevel,
    changedNodes: fields.metadata.changedNodes,
    changedLineCount: fields.metadata.changedLineCount,
    opCount: fields.metadata.opCount,
    validatedAt: fields.metadata.validatedAt,
  };
}

function findCandidate(records: readonly UnknownRecord[]): unknown {
  for (const record of records) {
    for (const key of ["validation_result", "validation", "validationResult"]) {
      const value = record[key];
      if (value !== undefined && value !== null) return value;
    }
  }
  return undefined;
}

/**
 * Parses the validation record from API record candidates (outer patch,
 * nested `patch`, and plan objects), synthesizing a valid legacy fallback.
 */
export function parsePatchValidation(
  records: readonly UnknownRecord[],
): FailureDetailPatchValidation {
  const base = readMetadata(records);
  const candidate = findCandidate(records);
  if (typeof candidate === "boolean" || typeof candidate === "string") {
    const token = validityToken(candidate);
    const raw = typeof candidate === "string" ? candidate.trim() : "";
    const valid = token !== null ? token : raw === "" ? true : false;
    return finishValidation(valid, {
      reason: null,
      error: token === null && raw !== "" ? raw : null,
      errors: [],
      checks: [],
      metadata: base,
    });
  }
  if (!isRecord(candidate)) {
    return finishValidation(true, {
      reason: null,
      error: null,
      errors: [],
      checks: [],
      metadata: base,
    });
  }
  const checks = parseChecks(candidate.checks ?? candidate.results);
  const explicit =
    firstValidity(candidate, ["valid", "ok", "passed"]) ??
    validityToken(candidate.status ?? candidate.result ?? candidate.outcome);
  const error = errorFromRecord(candidate);
  const errors = errorsFromRecord(candidate);
  let valid = explicit;
  if (valid === null) {
    if (checks.some((check) => !check.passed)) valid = false;
    else if (error !== null || errors.length > 0) valid = false;
    else valid = true;
  }
  const risk = firstString(candidate, ["risk_level", "riskLevel", "risk"]);
  const rawNodes = candidate.changed_nodes ?? candidate.changedNodes
    ?? candidate.affected_nodes ?? candidate.affectedNodes;
  const changedNodes = Array.isArray(rawNodes)
    ? stringArray(rawNodes)
    : base.changedNodes;
  const lineCount =
    finiteNumber(candidate.changed_line_count ?? candidate.changedLineCount) ??
    base.changedLineCount;
  const opCount =
    finiteNumber(candidate.op_count ?? candidate.ops_count ?? candidate.opCount ?? candidate.opsCount) ??
    (Array.isArray(candidate.ops) ? candidate.ops.length : null) ??
    base.opCount;
  return finishValidation(valid, {
    reason: firstString(candidate, ["reason", "refusal_reason", "refusalReason"]),
    error,
    errors,
    checks,
    metadata: {
      riskLevel: risk === null ? base.riskLevel : risk.toLowerCase(),
      changedNodes,
      changedLineCount: Math.max(0, Math.round(lineCount)),
      opCount: Math.max(0, Math.round(opCount)),
      validatedAt:
        firstString(candidate, ["validated_at", "validatedAt", "checked_at", "checkedAt"]) ??
        base.validatedAt,
    },
  });
}
