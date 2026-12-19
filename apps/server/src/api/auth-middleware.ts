/**
 * Session guard for `/api/*` (issue #86): verifies the opaque cookie through
 * the auth service and attaches the tenant-scoped auth context. Only the
 * login endpoint bypasses the guard.
 */
import type { MiddlewareHandler } from "hono";
import { readSessionToken } from "../auth/session.js";
import type { AuthService } from "../auth/service.js";
import type { AppEnv } from "./types.js";

const LOGIN_PATH = "/api/auth/login";

export function createAuthMiddleware(auth: AuthService): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.method.toUpperCase() === "POST" && c.req.path === LOGIN_PATH) {
      await next();
      return;
    }
    const token = readSessionToken(c.req.header("cookie"));
    const context = token === null ? null : await auth.verifySession(token);
    if (context === null) {
      return c.json({ error: "unauthorized" }, 401);
    }
    c.set("auth", context);
    await next();
  };
}
