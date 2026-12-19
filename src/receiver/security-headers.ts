import { createHash } from "node:crypto";
import type { Hono } from "hono";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
  htmlContentSecurityPolicy,
} from "../../packages/shared/src/security.js";

/**
 * Inline `<script>`/`<style>` hashing and CSP middleware for the legacy
 * receiver, which serves both the v2 static export at `/` and the htmx
 * dashboard (and its fragments) under `/dashboard`.
 */

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const INLINE_STYLE = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
const SRC_ATTRIBUTE = /(?:^|\s)src\s*=/i;
/** The htmx dashboard's pinned CDN script origin; never allowed elsewhere. */
const DASHBOARD_SCRIPT_ORIGINS = ["https://unpkg.com"] as const;

/** CSP source token for one exact inline block body. */
export function sha256SourceToken(content: string): string {
  return `'sha256-${createHash("sha256").update(content).digest("base64")}'`;
}

/** Hash every inline script/style block in `html`, skipping external scripts. */
export function extractInlineHashes(html: string): {
  scriptHashes: string[];
  styleHashes: string[];
} {
  const scriptHashes: string[] = [];
  const seenScripts = new Set<string>();
  for (const match of html.matchAll(INLINE_SCRIPT)) {
    const attributes = match[1] ?? "";
    const body = match[2] ?? "";
    if (SRC_ATTRIBUTE.test(attributes)) continue;
    const token = sha256SourceToken(body);
    if (seenScripts.has(token)) continue;
    seenScripts.add(token);
    scriptHashes.push(token);
  }
  const styleHashes: string[] = [];
  const seenStyles = new Set<string>();
  for (const match of html.matchAll(INLINE_STYLE)) {
    const body = match[2] ?? "";
    const token = sha256SourceToken(body);
    if (seenStyles.has(token)) continue;
    seenStyles.add(token);
    styleHashes.push(token);
  }
  return { scriptHashes, styleHashes };
}

function isDashboardPath(pathname: string): boolean {
  return pathname === "/dashboard" || pathname.startsWith("/dashboard/");
}

/** Build the exact HTML policy for one response body and request pathname. */
export function contentSecurityPolicyForHtml(html: string, pathname: string): string {
  const { scriptHashes, styleHashes } = extractInlineHashes(html);
  return htmlContentSecurityPolicy({
    scriptHashes,
    styleHashes,
    scriptOrigins: isDashboardPath(pathname) ? DASHBOARD_SCRIPT_ORIGINS : [],
  });
}

/**
 * Set the Content-Security-Policy header on every receiver response: HTML gets
 * a hash-allowlisted policy matching the observed body, everything else gets
 * the strict API policy. Register before routes so static and fallback
 * responses are covered too.
 */
export function registerSecurityHeaders(app: Hono): void {
  app.use("*", async (c, next) => {
    await next();
    // Static file serving may already set an exact policy from the full file
    // (HEAD responses have no body to hash here); preserve it.
    if (c.res.headers.has(CONTENT_SECURITY_POLICY_HEADER)) return;
    const contentType = (c.res.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("text/html")) {
      c.header(CONTENT_SECURITY_POLICY_HEADER, API_CONTENT_SECURITY_POLICY);
      return;
    }
    const html = await c.res.clone().text();
    c.header(CONTENT_SECURITY_POLICY_HEADER, contentSecurityPolicyForHtml(html, c.req.path));
  });
}
