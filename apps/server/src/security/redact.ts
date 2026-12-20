/**
 * Server-side redaction adapter (issue #92): composes the pure core redaction
 * rules with deep JSON traversal. Every `credentials` key is dropped, secret
 * named object fields are replaced, and every string is sanitized then
 * redacted so known credential patterns and high-entropy assignments never
 * reach stored artifacts, rows, or timelines.
 */
import { redact } from "@kintsugi/core";
import { sanitizeText } from "./sanitize.js";

export { redact, redactWorkflow } from "@kintsugi/core";

export const REDACTED = "[REDACTED]";

type UnknownRecord = Record<string, unknown>;

const SECRET_KEY_PATTERN =
  /(^|_)(password|passwd|pwd|secret|token|authorization|api_?key|private_?key)(_|$)/;

function isPlainRecord(value: unknown): value is UnknownRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function normalizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

function isSecretKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (normalized === "authorization") return true;
  return SECRET_KEY_PATTERN.test(normalized);
}

function isSecretLabel(value: unknown): boolean {
  if (typeof value !== "string" || value.trim() === "") return false;
  return isSecretKey(value);
}

/** Shared predicate for prompt/trace scrubbers that need secret field names. */
export function isSecretFieldName(key: string): boolean {
  return isSecretKey(key);
}

/** Shared predicate for objects carrying a secret header/parameter label. */
export function isSecretLabelValue(value: unknown): boolean {
  return isSecretLabel(value);
}

const SECRET_VALUE_FIELDS = new Set([
  "value",
  "values",
  "default_value",
  "defaultvalue",
  "secret_value",
  "secretvalue",
]);

/** Sanitizes and redacts one untrusted string without throwing. */
export function redactText(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    return redact(sanitizeText(value));
  } catch {
    return "";
  }
}

/**
 * Deep-copies JSON-shaped input: drops every `credentials` key (any case),
 * redacts secret-named fields to `[REDACTED]`, and sanitizes/redacts every
 * string. Never throws and never mutates its input.
 */
export function redactJson(value: unknown): unknown {
  try {
    return redactValue(value, new WeakSet<object>());
  } catch {
    return null;
  }
}

function redactValue(value: unknown, ancestors: WeakSet<object>): unknown {
  if (typeof value === "string") return redactText(value);
  if (
    value === null ||
    value === undefined ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) return "[Circular]";
    ancestors.add(value);
    try {
      return value.map((entry) => redactValue(entry, ancestors));
    } finally {
      ancestors.delete(value);
    }
  }
  if (isPlainRecord(value)) {
    if (ancestors.has(value)) return "[Circular]";
    ancestors.add(value);
    try {
      const copy: UnknownRecord = {};
      const secretLabeled = ["name", "key", "header", "headerName", "header_name"].some(
        (labelKey) => isSecretLabel(value[labelKey]),
      );
      for (const [key, entry] of Object.entries(value)) {
        const normalized = normalizeKey(key);
        if (normalized === "credentials") continue;
        if (isSecretKey(key)) {
          copy[key] = REDACTED;
          continue;
        }
        if (secretLabeled && SECRET_VALUE_FIELDS.has(normalized)) {
          copy[key] = REDACTED;
          continue;
        }
        copy[key] = redactValue(entry, ancestors);
      }
      return copy;
    } finally {
      ancestors.delete(value);
    }
  }
  return value;
}
