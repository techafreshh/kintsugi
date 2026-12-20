/**
 * Prompt secret scrubber (issue #95): collects secret-shaped values from raw
 * failure inputs (secret-named fields, secret-labeled header parameters,
 * Bearer/keyed assignments) and removes every echo of them from prompt data
 * and trace error strings. Works with security/redact.ts to cover arbitrary
 * instance API keys echoed outside their original field.
 */
import { isSecretFieldName, isSecretLabelValue } from "../security/redact.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MIN_SECRET_LENGTH = 6;
const SECRET_VALUE_FIELD_NAMES = new Set([
  "value",
  "values",
  "default_value",
  "defaultvalue",
  "secret_value",
  "secretvalue",
]);

function normalizeFieldName(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}


function addSecretString(value: unknown, secrets: Set<string>): void {
  if (typeof value !== "string") return;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "[REDACTED]") return;
  const candidates = [trimmed];
  const bearer = /^Bearer\s+(.+)$/i.exec(trimmed);
  if (bearer !== null && bearer[1] !== undefined) candidates.push(bearer[1].trim());
  for (const candidate of candidates) {
    if (candidate.length >= MIN_SECRET_LENGTH && candidate !== "[REDACTED]") {
      secrets.add(candidate);
    }
  }
}

function addSecretStringsDeep(value: unknown, secrets: Set<string>): void {
  if (typeof value === "string") {
    addSecretString(value, secrets);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) addSecretStringsDeep(entry, secrets);
    return;
  }
  if (isRecord(value)) {
    for (const entry of Object.values(value)) addSecretStringsDeep(entry, secrets);
  }
}

function extractInlineSecrets(text: string, secrets: Set<string>): void {
  const bearer = /\bBearer\s+([A-Za-z0-9._~+/=-]{8,})/gi;
  for (const match of text.matchAll(bearer)) {
    if (match[1] !== undefined) addSecretString(match[1], secrets);
  }
  const keyed =
    /\b(?:api[-_]?key|token|secret|password|passwd|pwd|authorization)\s*[:=]\s*["']?([A-Za-z0-9._~+/=-]{8,})/gi;
  for (const match of text.matchAll(keyed)) {
    if (match[1] !== undefined) addSecretString(match[1], secrets);
  }
}

function collectSecretsUnsafe(
  value: unknown,
  secrets: Set<string>,
  ancestors: WeakSet<object>,
  depth: number,
): void {
  if (depth > 12) return;
  if (typeof value === "string") {
    extractInlineSecrets(value, secrets);
    return;
  }
  if (value === null || typeof value !== "object") return;
  if (ancestors.has(value)) return;
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      for (const entry of value) collectSecretsUnsafe(entry, secrets, ancestors, depth + 1);
      return;
    }
    if (!isRecord(value)) return;
    const secretLabeled = ["name", "key", "header", "headerName", "header_name"].some(
      (labelKey) => isSecretLabelValue(value[labelKey]),
    );
    for (const [key, entry] of Object.entries(value)) {
      if (
        isSecretFieldName(key) ||
        (secretLabeled && SECRET_VALUE_FIELD_NAMES.has(normalizeFieldName(key)))
      ) {
        addSecretStringsDeep(entry, secrets);
        continue;
      }
      collectSecretsUnsafe(entry, secrets, ancestors, depth + 1);
    }
  } finally {
    ancestors.delete(value);
  }
}

export function collectSecretValues(data: unknown): string[] {
  const secrets = new Set<string>();
  try {
    collectSecretsUnsafe(data, secrets, new WeakSet<object>(), 0);
  } catch {
    // Secret collection is best-effort; redaction still runs afterward.
  }
  return [...secrets].sort((left, right) => right.length - left.length);
}

export function scrubSecretsInText(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret !== "" && result.includes(secret)) {
      result = result.split(secret).join("[REDACTED]");
    }
  }
  return result;
}

export function scrubSecretsDeep(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return scrubSecretsInText(value, secrets);
  if (Array.isArray(value)) {
    return value.map((entry) => scrubSecretsDeep(entry, secrets));
  }
  if (isRecord(value)) {
    const copy: UnknownRecord = {};
    for (const [key, entry] of Object.entries(value)) {
      copy[scrubSecretsInText(key, secrets)] = scrubSecretsDeep(entry, secrets);
    }
    return copy;
  }
  return value;
}

