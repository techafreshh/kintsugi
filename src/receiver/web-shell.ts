import { existsSync, readFileSync } from "node:fs";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";
import { CONTENT_SECURITY_POLICY_HEADER } from "../../packages/shared/src/security.js";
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
export function registerWebShell(app: Hono, roots: readonly string[] = resolveWebRoots()): void {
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
