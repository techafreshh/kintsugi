/**
 * Session guard for `/api/*` (issue #86): verifies the opaque cookie through
 * the auth service and attaches the tenant-scoped auth context. Public POST
 * auth routes and the exact public read-only demo routes bypass the guard;
 * unmatched method+path requests fall through to the JSON 404 handler; any
 * mutating request authenticated as the fixed demo tenant is refused with
 * `403 demo_read_only` (issue #109).
 */
import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { resolveDemoPreviewAuth } from "../auth/preview.js";
import type { AuthContext, AuthService } from "../auth/service.js";
import { readSessionToken } from "../auth/session.js";
import { DEMO_TENANT_ID, isPublicDemoPath } from "../demo/ids.js";
import type { AppEnv } from "./types.js";

const PUBLIC_AUTH_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/register",
  "/api/auth/signup",
]);
const READ_ONLY_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function hasMatchedEndpoint(c: Context<AppEnv>): boolean {
  return matchedRoutes(c).some((route) => !route.path.endsWith("*"));
}

async function resolveContext(
  c: Context<AppEnv>,
  auth: AuthService,
): Promise<AuthContext | null> {
  const cookie = c.req.header("cookie");
  const token = readSessionToken(cookie);
  // A real session cookie always wins; an invalid token is never downgraded
  // to the read-only demo preview.
  if (token !== null) return auth.verifySession(token);
  return resolveDemoPreviewAuth(cookie);
}

export function createSessionGuard(auth: AuthService): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const context = await resolveContext(c, auth);
    if (context === null) {
      return c.json({ error: "unauthorized" }, 401);
    }
    c.set("auth", context);
    await next();
  };
}

export function createAuthMiddleware(auth: AuthService): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === "POST" && PUBLIC_AUTH_PATHS.has(c.req.path)) {
      await next();
      return;
    }
    if (isPublicDemoPath(c.req.path)) {
      await next();
      return;
    }
    if (!hasMatchedEndpoint(c)) {
      await next();
      return;
    }
    const context = await resolveContext(c, auth);
    if (context === null) {
      return c.json({ error: "unauthorized" }, 401);
    }
    c.set("auth", context);
    if (
      context.tenantId === DEMO_TENANT_ID &&
      !READ_ONLY_METHODS.has(method)
    ) {
      return c.json({ error: "demo_read_only" }, 403);
    }
    await next();
  };
}
