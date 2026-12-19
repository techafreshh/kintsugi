/**
 * Content-Security-Policy contract shared by every HTTP surface. Pure data and
 * string building only: no Node builtins, no framework imports, no I/O.
 */

export const CONTENT_SECURITY_POLICY_HEADER = "Content-Security-Policy";

/**
 * Strict policy for non-HTML responses (JSON APIs, readiness probes, error
 * fallbacks): same-origin fetching only and no active embedding or forms.
 */
export const API_CONTENT_SECURITY_POLICY =
  "default-src 'self'; " +
  "script-src 'self'; " +
  "style-src 'self'; " +
  "img-src 'self'; " +
  "font-src 'self'; " +
  "connect-src 'self'; " +
  "media-src 'none'; " +
  "object-src 'none'; " +
  "base-uri 'none'; " +
  "form-action 'none'; " +
  "frame-ancestors 'none'";

export interface HtmlCspOptions {
  /** CSP source tokens (`'sha256-<base64>'`) for inline `<script>` blocks. */
  scriptHashes?: readonly string[] | undefined;
  /** CSP source tokens (`'sha256-<base64>'`) for inline `<style>` blocks. */
  styleHashes?: readonly string[] | undefined;
  /** Extra exact origins permitted in `script-src` (for example a pinned CDN). */
  scriptOrigins?: readonly string[] | undefined;
}

/** Deduplicate source tokens while preserving their original order. */
function uniqueTokens(tokens: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of tokens ?? []) {
    const trimmed = token.trim();
    if (trimmed === "" || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/** Caller-supplied digest function (keeps this module free of Node builtins). */
export type InlineContentHasher = (content: string) => string;

export interface InlineBlockHashes {
  scriptHashes: string[];
  styleHashes: string[];
}

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const INLINE_STYLE = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
const SRC_ATTRIBUTE = /(?:^|\s)src\s*=/i;

/**
 * Hash inline script/style block bodies in `html`, skipping external
 * `<script src=...>` tags; duplicates collapse in first-seen order.
 */
export function extractInlineHashes(html: string, hash: InlineContentHasher): InlineBlockHashes {
  const scriptHashes: string[] = [];
  for (const match of html.matchAll(INLINE_SCRIPT)) {
    if (SRC_ATTRIBUTE.test(match[1] ?? "")) continue;
    scriptHashes.push(hash(match[2] ?? ""));
  }
  const styleHashes: string[] = [];
  for (const match of html.matchAll(INLINE_STYLE)) {
    styleHashes.push(hash(match[2] ?? ""));
  }
  return {
    scriptHashes: uniqueTokens(scriptHashes),
    styleHashes: uniqueTokens(styleHashes),
  };
}

/**
 * Policy for HTML responses: inline `<script>` and `<style>` blocks are
 * permitted only through exact SHA-256 hashes, and any extra script origin
 * must be supplied explicitly by the caller.
 */
export function htmlContentSecurityPolicy(options: HtmlCspOptions = {}): string {
  const scriptHashes = uniqueTokens(options.scriptHashes);
  const styleHashes = uniqueTokens(options.styleHashes);
  const scriptOrigins = uniqueTokens(options.scriptOrigins);
  return (
    "default-src 'self'; " +
    `script-src ${["'self'", ...scriptOrigins, ...scriptHashes].join(" ")}; ` +
    `style-src ${["'self'", ...styleHashes].join(" ")}; ` +
    "img-src 'self' data:; " +
    "font-src 'self'; " +
    "connect-src 'self'; " +
    "media-src 'none'; " +
    "object-src 'none'; " +
    "base-uri 'self'; " +
    "form-action 'self'; " +
    "frame-ancestors 'none'"
  );
}

export interface HtmlContentSecurityPolicyForHtmlOptions {
  hash: InlineContentHasher;
  scriptOrigins?: readonly string[] | undefined;
}

/** Derive the exact HTML policy for one response body from its inline blocks. */
export function htmlContentSecurityPolicyForHtml(
  html: string,
  options: HtmlContentSecurityPolicyForHtmlOptions,
): string {
  const { scriptHashes, styleHashes } = extractInlineHashes(html, options.hash);
  return htmlContentSecurityPolicy({
    scriptHashes,
    styleHashes,
    scriptOrigins: options.scriptOrigins,
  });
}
