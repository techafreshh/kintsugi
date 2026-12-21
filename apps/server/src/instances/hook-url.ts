/**
 * Hook URL origin policy (issue #176): the returned hook URL is built from an
 * operator-configured public base when present, otherwise from the direct
 * request origin. Forwarded headers are never consulted because they are
 * caller-controlled. Pure parsing/composition only; no framework or I/O.
 */

export interface BuildHookUrlInput {
  publicUrl: string | null | undefined;
  requestUrl: string;
  token: string;
}

/**
 * Normalizes an operator-supplied public base URL. Blank, unparseable,
 * non-http(s), credentialed, query-bearing, or fragment-bearing values are
 * invalid and return `null`. Trailing slashes are stripped while preserving a
 * base path; default ports normalize through `URL.origin`.
 */
export function normalizePublicBaseUrl(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.includes("?") || trimmed.includes("#")) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.hostname === "") return null;
  if (url.username !== "" || url.password !== "") return null;
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

/** Derives the origin from the direct request URL, ignoring any proxy headers. */
export function directRequestOrigin(requestUrl: string): string {
  try {
    const url = new URL(requestUrl);
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname !== ""
    ) {
      return url.origin;
    }
  } catch {
    // Fall through to the fixed fallback for malformed request URLs.
  }
  return "http://localhost";
}

/** Builds `<base>/hooks/<encoded-token>` from the configured or direct origin. */
export function buildHookUrl(input: BuildHookUrlInput): string {
  const base =
    normalizePublicBaseUrl(input.publicUrl) ??
    directRequestOrigin(input.requestUrl);
  return `${base}/hooks/${encodeURIComponent(input.token)}`;
}
