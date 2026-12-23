/**
 * Instance scope normalization shared by the server and web (issue #448).
 * Older onboarding probes persisted the fabricated placeholder
 * `["workflows:read"]` when n8n did not expose real scopes; treat that exact
 * single-token set as "no scopes recorded" while preserving real scope sets.
 * Pure rules: no Node, framework, or I/O imports.
 */

const LEGACY_PLACEHOLDER_SCOPE = "workflows:read";

/** True only when the non-blank scope tokens are exactly one legacy
 * `workflows:read` placeholder (trimmed, case-insensitive). */
export function isLegacyPlaceholderScopes(scopes: readonly string[]): boolean {
  const meaningful = scopes
    .map((scope) => scope.trim())
    .filter((scope) => scope !== "");
  return (
    meaningful.length === 1 &&
    meaningful[0]?.toLowerCase() === LEGACY_PLACEHOLDER_SCOPE
  );
}

/** Normalizes legacy placeholder scopes to `[]`; otherwise returns a copy. */
export function normalizeInstanceScopes(scopes: readonly string[]): string[] {
  return isLegacyPlaceholderScopes(scopes) ? [] : [...scopes];
}
