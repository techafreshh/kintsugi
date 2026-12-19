/**
 * Server-side sanitizer adapter (issue #92): keeps the pure core sanitizer as
 * the single rule source and exposes a never-throwing string helper for
 * artifact text fields.
 */
import { sanitize } from "@kintsugi/core";
import type { SanitizeResult } from "@kintsugi/core";

export { sanitize, sanitizeSearchResult } from "@kintsugi/core";
export type {
  SanitizeFlag,
  SanitizeResult,
  SanitizedSearchResult,
} from "@kintsugi/core";

/** Sanitizes untrusted text; non-strings become the empty string. */
export function sanitizeText(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    const result: SanitizeResult = sanitize(value);
    return result.text;
  } catch {
    return "";
  }
}
