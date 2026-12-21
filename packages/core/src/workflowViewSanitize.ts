/**
 * Untrusted string and structure sanitization gate for the workflow view:
 * sanitize, redact, truncate, and bound arrays/nesting before anything leaves
 * the view. Pure over arbitrary untrusted data.
 */

import { sanitize } from "./sanitize.js";
import { redact } from "./redact.js";

/** String-length cap per untrusted string; longer values get an ellipsis. */
const MAX_STRING_CHARS = 200;
/** Array-item cap inside sanitized structures. */
const MAX_ARRAY_ITEMS = 10;
/** Nesting cap inside sanitized structures; deeper containers collapse. Set
 * above 3 so real n8n task data (data.main[0][0].json.<fields>, payload
 * fields at depth 5) survives intact while runaway nesting stays bounded. */
const MAX_DEPTH = 8;

/** Full string gate for every untrusted string leaving this module: sanitize
 * first (so invisible-char trickery collapses before pattern matching), then
 * redact (secret boundary), then truncate (never cuts a live secret). */
export function sanitizeText(value: unknown): string {
  if (typeof value !== "string") return "";
  return truncateText(redact(sanitize(value).text));
}

function truncateText(text: string): string {
  return text.length <= MAX_STRING_CHARS ? text : `${text.slice(0, MAX_STRING_CHARS)}…`;
}

/** Redacted error text: message, else description, else stringified error. */
export function extractErrorText(errorValue: unknown): string | null {
  if (typeof errorValue === "string") return emptyToNull(sanitizeText(errorValue));
  if (isPlainObject(errorValue)) {
    if (typeof errorValue.message === "string" && errorValue.message !== "") {
      return emptyToNull(sanitizeText(errorValue.message));
    }
    if (typeof errorValue.description === "string" && errorValue.description !== "") {
      return emptyToNull(sanitizeText(errorValue.description));
    }
  }
  try {
    const text = JSON.stringify(errorValue);
    return text === undefined ? null : emptyToNull(sanitizeText(text));
  } catch {
    // Circular or otherwise unserializable error values must not throw.
    return null;
  }
}

function emptyToNull(text: string): string | null {
  return text === "" ? null : text;
}

/**
 * Deep sanitize/truncate for untrusted structures (parameters, input data,
 * trigger payloads, diff values): every string through the full gate, arrays
 * capped at MAX_ARRAY_ITEMS, nesting capped at MAX_DEPTH (deeper containers
 * collapse to a "[truncated]" marker), non-plain objects pass through by
 * reference like redactWorkflow, and undefined survives (absent diff sides).
 */
export function sanitizeDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return sanitizeText(value);
  if (value === undefined || value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeDeep(item, depth + 1));
  }
  if (isPlainObject(value)) {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      copy[key] = sanitizeDeep(item, depth + 1);
    }
    return copy;
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
