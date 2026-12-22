/** Tolerant value coercion helpers shared by failure detail payload parsing. */

export type UnknownRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function trimmedString(value: unknown): string | null {
  const text = nonEmptyString(value);
  return text === null ? null : text.trim();
}

export function firstRaw(
  record: UnknownRecord,
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) {
      return record[key];
    }
  }
  return undefined;
}

export function firstString(
  record: UnknownRecord,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = trimmedString(record[key]);
    if (value !== null) return value;
  }
  return null;
}

export function stringFrom(
  records: readonly UnknownRecord[],
  keys: readonly string[],
): string | null {
  for (const record of records) {
    const value = firstString(record, keys);
    if (value !== null) return value;
  }
  return null;
}

export function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
  }
  return null;
}

export function numberFrom(
  records: readonly UnknownRecord[],
  keys: readonly string[],
): number | null {
  for (const record of records) {
    const numeric = finiteNumber(firstRaw(record, keys));
    if (numeric !== null) return numeric;
  }
  return null;
}

export function nonNegativeInt(value: unknown, fallback = 0): number {
  const numeric = finiteNumber(value);
  return numeric === null ? fallback : Math.max(0, Math.round(numeric));
}

export function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const entry of value) {
    const text = trimmedString(entry);
    if (text !== null && !result.includes(text)) result.push(text);
  }
  return result;
}

export function parseBool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (["true", "1", "yes", "pass", "passed", "ok", "success", "succeeded"].includes(key)) {
    return true;
  }
  if (["false", "0", "no", "fail", "failed", "error", "errored"].includes(key)) {
    return false;
  }
  return null;
}

export function errorMessageFrom(record: UnknownRecord): string | null {
  for (const key of ["error_message", "errorMessage", "error"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
    if (isRecord(value)) {
      const nested = firstString(value, ["message", "error", "code"]);
      if (nested !== null) return nested;
    }
  }
  return null;
}

export function normalizeOutcomeToken(value: unknown): string | null {
  const raw = trimmedString(value);
  if (raw === null) return null;
  const key = raw.toLowerCase().replace(/[\s-]+/g, "_");
  if (["passed", "pass", "ok", "success", "succeeded", "true"].includes(key)) {
    return "passed";
  }
  if (["failed", "fail", "failure", "false"].includes(key)) return "failed";
  if (["error", "errored", "exception", "errored_out"].includes(key)) {
    return "error";
  }
  return key;
}

/** Extracts a plain-language API message from an error body, if present. */
export function apiMessageFrom(value: unknown): string | null {
  if (!isRecord(value)) return null;
  for (const key of ["message", "error", "reason"]) {
    const raw = value[key];
    const text = trimmedString(raw);
    if (text !== null) return text;
    if (isRecord(raw)) {
      const nested = firstString(raw, ["message", "error", "reason"]);
      if (nested !== null) return nested;
    }
  }
  return null;
}
