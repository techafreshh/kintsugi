import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "../../packages/shared/src/security.js";
import {
  demoPreviewSetCookie,
  hasDemoPreviewCookie,
  hasSessionCookie,
  hasSessionHintCookie,
  sessionHintSetCookie,
} from "../../packages/shared/src/session.js";
import {
  isAuthenticatedPagePath,
  isDemoPreviewEntryPath,
  resolveFailureDetailShell,
} from "../../packages/shared/src/static-routes.js";
import { contentSecurityPolicyForHtml } from "./security-headers.js";

/**
 * Hosting for the v2 Next.js static export (issue #120): `npm run build`
 * copies `apps/web/out` into `dist/public`, and the receiver serves that
 * directory at `/` so the tour port shows the v2 shell instead of the legacy
 * htmx dashboard (which now lives at `/dashboard`).
 */

/** Default export roots tried in order: built output first, source export fallback. */
const DEFAULT_WEB_ROOTS = ["dist/public", "apps/web/out"] as const;

/**
 * Locate the built web export roots: a non-blank `KINTSUGI_WEB_ROOT` override
 * replaces the defaults (mirroring `resolvePort`'s trim-and-fall-through env
 * parsing); only existing directories are kept.
 */
export function resolveWebRoots(env: NodeJS.ProcessEnv = process.env): string[] {
  const override = env.KINTSUGI_WEB_ROOT;
  const trimmed = override?.trim() ?? "";
  const candidates = trimmed !== "" ? [trimmed] : [...DEFAULT_WEB_ROOTS];
  return candidates.filter((root) => existsSync(root));
}

/**
 * Mount every existing export root at `/*`. Registered after the API routes
 * so `/healthz`, `/error-hook`, and `/repair-events*` keep winning; missing
 * files fall through to the app's JSON notFound handler.
 */
function requestIsSecure(url: string, forwardedProto: string | undefined): boolean {
  const first = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  if (first === "https") return true;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

export function registerWebShell(app: Hono, roots: readonly string[] = resolveWebRoots()): void {
  // Authenticated app routes: without a session, readable hint, or read-only
  // demo preview cookie the visitor has never signed in, so redirect before
  // serving any shell HTML. A session or preview cookie alone gains the hint
  // so the client can distinguish an expired session (401 -> inline alert)
  // from a signed-out visitor. Anonymous HTML GETs to the public preview entry
  // pages issue the demo preview and hint cookies (issue #374).
  app.use("*", async (c, next) => {
    const method = c.req.method.toUpperCase();
    const cookie = c.req.header("cookie");
    const secure = requestIsSecure(
      c.req.url,
      c.req.header("x-forwarded-proto"),
    );
    if (
      (method === "GET" || method === "HEAD") &&
      isAuthenticatedPagePath(c.req.path)
    ) {
      const hasCredentials =
        hasSessionCookie(cookie) ||
        hasSessionHintCookie(cookie) ||
        hasDemoPreviewCookie(cookie);
      if (!hasCredentials) {
        c.header("Cache-Control", "no-store");
        return c.redirect("/login", 302);
      }
      if (
        (hasSessionCookie(cookie) || hasDemoPreviewCookie(cookie)) &&
        !hasSessionHintCookie(cookie)
      ) {
        c.header("Set-Cookie", sessionHintSetCookie(secure));
      }
    }
    const issuePreview =
      method === "GET" &&
      isDemoPreviewEntryPath(c.req.path) &&
      !hasSessionCookie(cookie) &&
      !hasSessionHintCookie(cookie) &&
      !hasDemoPreviewCookie(cookie);
    await next();
    if (!issuePreview) return;
    const contentType = (c.res.headers.get("content-type") ?? "").toLowerCase();
    if (c.res.status !== 200 || !contentType.includes("text/html")) return;
    c.header("Set-Cookie", demoPreviewSetCookie(secure), { append: true });
    c.header("Set-Cookie", sessionHintSetCookie(secure), { append: true });
  });
  // Dynamic failure detail paths map to the exported placeholder shell
  // (issue #105); resolve before the static loop so any single-segment id and
  // its RSC payload share the same hashed-CSP response contract.
  app.use("*", async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      await next();
      return;
    }
    const shell = resolveFailureDetailShell(c.req.path);
    if (shell === null) {
      await next();
      return;
    }
    for (const root of roots) {
      const file = join(root, shell.shellPath);
      if (!existsSync(file)) continue;
      const text = readFileSync(file, "utf8");
      if (shell.kind === "rsc") {
        c.header("Content-Type", "text/plain; charset=utf-8");
        c.header(CONTENT_SECURITY_POLICY_HEADER, API_CONTENT_SECURITY_POLICY);
      } else {
        c.header("Content-Type", "text/html; charset=utf-8");
        c.header(
          CONTENT_SECURITY_POLICY_HEADER,
          contentSecurityPolicyForHtml(text, c.req.path),
        );
      }
      if (method === "HEAD") return c.body(null, 200);
      return c.body(text, 200);
    }
    await next();
  });
  for (const root of roots) {
    if (!existsSync(root)) continue;
    app.use(
      "/*",
      serveStatic({
        root,
        // Hash the complete file here so HEAD/Range responses carry the same
        // inline-block allowlist as a full GET (their bodies are empty/partial).
        onFound(path, c) {
          const contentType = (c.res.headers.get("content-type") ?? "").toLowerCase();
          if (!contentType.includes("text/html")) return;
          try {
            const html = readFileSync(path, "utf8");
            c.header(
              CONTENT_SECURITY_POLICY_HEADER,
              contentSecurityPolicyForHtml(html, c.req.path),
            );
          } catch {
            // Let the security middleware hash the response body as fallback.
          }
        },
      }),
    );
  }
}
