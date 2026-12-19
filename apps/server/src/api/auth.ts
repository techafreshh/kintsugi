/**
 * Auth HTTP routes (issue #86): login, current session, and logout. Route
 * handlers only parse/validate input and shape responses; credential checks
 * and session SQL live under `src/auth/` and `src/db/`.
 */
import type { Hono } from "hono";
import {
  clearSessionCookie,
  isSecureRequest,
  readSessionToken,
  serializeSessionCookie,
} from "../auth/session.js";
import type { AuthContext, AuthService } from "../auth/service.js";
import type { AppEnv } from "./types.js";

interface ParsedLoginBody {
  email: string;
  password: string;
  tenantSlug?: string;
}

function parseLoginBody(value: unknown): ParsedLoginBody | null {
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
} {
  return {
    tenant_id: context.tenantId,
    user_id: context.userId,
    role: context.role,
  };
}

export function registerAuthRoutes(app: Hono<AppEnv>, auth: AuthService): void {
  app.post("/api/auth/login", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_request" }, 400);
    }
    const parsed = parseLoginBody(body);
    if (parsed === null) {
      return c.json({ error: "invalid_request" }, 400);
    }

    const result = await auth.login(parsed);
    if (result === null) {
      return c.json({ error: "invalid_credentials" }, 401);
    }
    const secure = requestIsSecure(c.req.url, c.req.header("x-forwarded-proto"));
    c.header(
      "Set-Cookie",
      serializeSessionCookie(result.token, {
        maxAgeSeconds: result.ttlSeconds,
        secure,
      }),
    );
    return c.json(authResponse(result.auth), 200);
  });

  app.get("/api/auth/me", (c) => c.json(authResponse(c.get("auth")), 200));

  app.post("/api/auth/logout", async (c) => {
    const token = readSessionToken(c.req.header("cookie"));
    if (token !== null) {
      await auth.logout(token, c.get("auth").tenantId);
    }
    const secure = requestIsSecure(c.req.url, c.req.header("x-forwarded-proto"));
    c.header("Set-Cookie", clearSessionCookie({ secure }));
    return c.json({ ok: true }, 200);
  });
}
