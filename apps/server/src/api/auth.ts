/**
 * Auth HTTP routes (issue #86): login, current session, and logout. Login and
 * logout throttling run as route middleware (issues #166, #168); route
 * handlers only parse/shape HTTP while credential checks and session SQL live
 * under `src/auth/` and `src/db/`.
 */
import type { Context, Hono, MiddlewareHandler } from "hono";
import {
  createLoginRateLimiter,
  createLogoutRateLimiter,
  type LoginAttempt,
  type LoginRateLimiter,
  type LogoutRateLimiter,
  type RateLimitDecision,
} from "../auth/rate-limit.js";
import { createSessionGuard } from "./auth-middleware.js";
import {
  clearSessionCookie,
  demoPreviewClearSetCookie,
  hasDemoPreviewCookie,
  isSecureRequest,
  readSessionToken,
  serializeSessionCookie,
  sessionHintClearSetCookie,
  sessionHintSetCookie,
} from "../auth/session.js";
import type { AuthContext, AuthService, LoginInput } from "../auth/service.js";
import { clientAddress } from "./client-ip.js";
import type { AppEnv } from "./types.js";

function parseLoginBody(value: unknown): LoginInput | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.email !== "string" || record.email.trim() === "") return null;
  if (typeof record.password !== "string" || record.password === "") return null;

  const rawSlug = record.tenant_slug ?? record.tenantSlug;
  let tenantSlug: string | undefined;
  if (rawSlug !== undefined && rawSlug !== null) {
    if (typeof rawSlug !== "string") return null;
    const trimmed = rawSlug.trim();
    if (trimmed !== "") tenantSlug = trimmed;
  }
  return { email: record.email.trim(), password: record.password, tenantSlug };
}

function requestIsSecure(url: string, forwardedProto: string | undefined): boolean {
  return isSecureRequest(url, forwardedProto);
}

function authResponse(context: AuthContext): {
  tenant_id: string;
  user_id: string;
  role: AuthContext["role"];
  preview?: true;
} {
  return {
    tenant_id: context.tenantId,
    user_id: context.userId,
    role: context.role,
    ...(context.preview === true ? { preview: true as const } : {}),
  };
}

function rateLimited(c: Context<AppEnv>, decision: RateLimitDecision): Response {
  c.header("Retry-After", String(decision.retryAfterSeconds));
  return c.json({ error: "rate_limited" }, 429);
}

export function createLoginRateLimitMiddleware(
  rateLimiter: LoginRateLimiter,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const ip = clientAddress(c);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      body = undefined;
    }
    const input = parseLoginBody(body);
    if (input === null) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const attempt: LoginAttempt = { ip, account: input.email.toLowerCase() };
    const decision = rateLimiter.consume(attempt);
    if (!decision.allowed) {
      return rateLimited(c, decision);
    }
    c.set("loginRateLimit", { attempt, input });
    await next();
  };
}

export function createLogoutRateLimitMiddleware(
  rateLimiter: LogoutRateLimiter,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const decision = rateLimiter.consume({ ip: clientAddress(c) });
    if (!decision.allowed) {
      return rateLimited(c, decision);
    }
    await next();
  };
}

export function registerAuthRoutes(
  app: Hono<AppEnv>,
  auth: AuthService,
  rateLimiter: LoginRateLimiter = createLoginRateLimiter(),
  logoutRateLimiter: LogoutRateLimiter = createLogoutRateLimiter(),
): void {
  app.post("/api/auth/login", createLoginRateLimitMiddleware(rateLimiter), async (c) => {
    const { attempt, input } = c.get("loginRateLimit");
    const result = await auth.login(input);
    if (result === null) {
      rateLimiter.recordFailure(attempt);
      return c.json({ error: "invalid_credentials" }, 401);
    }
    rateLimiter.recordSuccess(attempt);
    const secure = requestIsSecure(c.req.url, c.req.header("x-forwarded-proto"));
    c.header(
      "Set-Cookie",
      serializeSessionCookie(result.token, {
        maxAgeSeconds: result.ttlSeconds,
        secure,
      }),
    );
    c.header("Set-Cookie", sessionHintSetCookie(secure), { append: true });
    if (hasDemoPreviewCookie(c.req.header("cookie"))) {
      c.header("Set-Cookie", demoPreviewClearSetCookie(secure), {
        append: true,
      });
    }
    return c.json(authResponse(result.auth), 200);
  });

  app.get("/api/auth/me", (c) => c.json(authResponse(c.get("auth")), 200));

  app.post("/api/auth/logout", createLogoutRateLimitMiddleware(logoutRateLimiter), createSessionGuard(auth), async (c) => {
    const cookie = c.req.header("cookie");
    const token = readSessionToken(cookie);
    if (token !== null) {
      await auth.logout(token, c.get("auth").tenantId);
    }
    const secure = requestIsSecure(c.req.url, c.req.header("x-forwarded-proto"));
    c.header("Set-Cookie", clearSessionCookie({ secure }));
    c.header("Set-Cookie", sessionHintClearSetCookie(secure), { append: true });
    if (hasDemoPreviewCookie(cookie)) {
      c.header("Set-Cookie", demoPreviewClearSetCookie(secure), {
        append: true,
      });
    }
    return c.json({ ok: true }, 200);
  });
}
