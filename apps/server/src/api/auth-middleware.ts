/**
 * Session guard for `/api/*` (issue #86): verifies the opaque cookie through
 * the auth service and attaches the tenant-scoped auth context. Public POST
 * auth routes bypass the global guard and compose their own middleware chains.
 */
import type { MiddlewareHandler } from "hono";
import { readSessionToken } from "../auth/session.js";
import type { AuthService } from "../auth/service.js";
import type { AppEnv } from "./types.js";

const PUBLIC_AUTH_PATHS = new Set(["/api/auth/login", "/api/auth/logout"]);

export function createSessionGuard(auth: AuthService): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = readSessionToken(c.req.header("cookie"));
    const context = token === null ? null : await auth.verifySession(token);
    if (context === null) {
      return c.json({ error: "unauthorized" }, 401);
    }
    c.set("auth", context);
    await next();
  };
}

export function createAuthMiddleware(auth: AuthService): MiddlewareHandler<AppEnv> {
  const guard = createSessionGuard(auth);
  return async (c, next) => {
    if (c.req.method.toUpperCase() === "POST" && PUBLIC_AUTH_PATHS.has(c.req.path)) {
      await next();
      return;
    }
    return guard(c, next);
  };
}
