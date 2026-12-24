/**
 * Secret scrubber (issues #95/#195): collects secret-shaped values from raw
 * failure inputs (secret-named fields, secret-labeled header parameters,
 * Bearer/keyed assignments) and removes every echo of them from prompt data,
 * evidence quotes, and trace error strings. Works with security/redact.ts to
 * cover arbitrary instance API keys echoed outside their original field.
 */
import { isSecretFieldName, isSecretLabelValue } from "./redact.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MIN_SECRET_LENGTH = 6;
const REDACTED_VALUE = "[REDACTED]";
const BARE_TOKEN_PATTERN = /[A-Za-z0-9][A-Za-z0-9._~+/=-]{11,}/g;
const SECRET_SEGMENT_PATTERN =
  /^(?:api[-_]?key|apikey|keys?|tokens?|secrets?|password|passwd|credentials?)$/i;
const NODE_TYPE_PATTERN = /^n8n-nodes-/i;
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

function countCharClass(value: string, pattern: RegExp): number {
  const matches = value.match(pattern);
  return matches === null ? 0 : matches.length;
}

/**
 * Recognizes bare secret tokens that appear outside labeled fields: a
 * high-entropy mix of letters and digits, or a long hyphenated token carrying
 * a secret-like segment (e.g. an API key echoed in free-form error prose).
 */
function looksLikeBareSecret(token: string): boolean {
  if (token.length < 12 || NODE_TYPE_PATTERN.test(token)) return false;
  const letters = countCharClass(token, /[A-Za-z]/g);
  const digits = countCharClass(token, /[0-9]/g);
  if (token.length >= 14 && letters >= 4 && digits >= 2) return true;
  if (token.length >= 16) {
    const segments = token
      .split(/[-_.]+/)
      .filter((segment) => segment !== "");
    if (
      segments.length >= 2 &&
      segments.some((segment) => SECRET_SEGMENT_PATTERN.test(segment))
    ) {
      return true;
    }
  }
  return false;
}

function extractBareSecretTokens(text: string, secrets: Set<string>): void {
  for (const match of text.matchAll(BARE_TOKEN_PATTERN)) {
    const token = match[0];
    if (token !== undefined && looksLikeBareSecret(token)) {
      addSecretString(token, secrets);
    }
  }
}

function extractInlineSecrets(text: string, secrets: Set<string>): void {
  const bearer = /\bBearer\s+([A-Za-z0-9._~+/=-]{8,})/gi;
  for (const match of text.matchAll(bearer)) {
    if (match[1] !== undefined) addSecretString(match[1], secrets);
  }
  const keyed =
    // Escaped-delimiter values carry outer-encoded JSON content, so inner
    // quotes (3 backslashes + quote) and backslashes (4) are consumed as units
    // and the match stops at the first true closing \" instead of a sibling.
    /\b(?:password|passwd|pwd|secret|token|api[-_]?key|access[-_]?token|auth[-_]?token|refresh[-_]?token|client[-_]?secret|private[-_]?key|authorization)\\?["']?\s*[:=]\s*(?:\\"((?:\\\\\\"|\\\\\\\\|\\\\[^"\\]|[^"\\])*)\\"|\\'((?:\\\\\\'|\\\\\\\\|\\\\[^'\\]|[^'\\])*)\\'|"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)'|([A-Za-z0-9._~+/=-]{8,}))/gi;
  for (const match of text.matchAll(keyed)) {
    const captured = match.slice(1).find((group) => group !== undefined);
    if (captured === undefined) continue;
    addSecretString(captured, secrets);
    let decoded = captured;
    for (let pass = 0; pass < 2; pass += 1) {
      const next = decoded.replace(/\\(["'\\/])/g, "$1");
      if (next === decoded) break;
      addSecretString(next, secrets);
      decoded = next;
    }
  }
  extractBareSecretTokens(text, secrets);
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
      result = result.split(secret).join(REDACTED_VALUE);
    }
  }
  return result.replace(BARE_TOKEN_PATTERN, (token) =>
    looksLikeBareSecret(token) ? REDACTED_VALUE : token,
  );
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

