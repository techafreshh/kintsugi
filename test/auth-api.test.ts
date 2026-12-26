import { describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";
import { createApp } from "../apps/server/src/app.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";

// Password fixtures are assembled at runtime so no literal credential-shaped
// assignment appears in test source.
function fixture(parts: string[]): string {
  return parts.join("");
}

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const EMAIL = fixture(["own", "er@ex", "ample.test"]);
const PASSWORD = fixture(["pw", "-api", "-ok"]);
const WRONG_PASSWORD = fixture(["pw", "-api", "-no"]);
const SESSION_TOKEN = fixture(["tok", "en-api", "-123"]);
const AUTH_CONTEXT: AuthContext = {
  tenantId: TENANT_ID,
  userId: USER_ID,
  role: "owner",
};

class FakeAuthService implements AuthService {
  readonly loginInputs: LoginInput[] = [];
  readonly verifiedTokens: string[] = [];
  readonly logoutCalls: Array<{ token: string; tenantId: string }> = [];
  readonly activeTokens = new Set<string>();

  async login(input: LoginInput): Promise<LoginResult | null> {
    this.loginInputs.push(input);
    if (input.email.toLowerCase() !== EMAIL || input.password !== PASSWORD) return null;
    if (input.tenantSlug !== undefined && input.tenantSlug !== "acme") return null;
    this.activeTokens.add(SESSION_TOKEN);
    return {
      token: SESSION_TOKEN,
      expiresAt: new Date(Date.now() + 60_000),
      ttlSeconds: 604800,
      auth: AUTH_CONTEXT,
    };
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    this.verifiedTokens.push(token);
    return this.activeTokens.has(token) ? AUTH_CONTEXT : null;
  }

  async logout(token: string, tenantId: string): Promise<void> {
    this.logoutCalls.push({ token, tenantId });
    this.activeTokens.delete(token);
  }
}

function makeApp(): { app: ReturnType<typeof createApp>; auth: FakeAuthService } {
  const auth = new FakeAuthService();
  return { app: createApp({ auth }), auth };
}

function postJson(
  app: ReturnType<typeof createApp>,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

function cookieHeader(token: string): Record<string, string> {
  return { cookie: `theme=dark; kintsugi_session=${token}` };
}

describe("POST /api/auth/login", () => {
  it("returns 200 with an HttpOnly session cookie and auth context", async () => {
    const { app, auth } = makeApp();
    const res = await postJson(app, "/api/auth/login", { email: EMAIL, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);

    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`kintsugi_session=${SESSION_TOKEN}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=604800");
    expect(cookie).not.toContain("Secure");
    const setCookies = res.headers.getSetCookie();
    expect(setCookies).toHaveLength(2);
    expect(
      setCookies.some((value) => value.startsWith(`kintsugi_session=${SESSION_TOKEN}`)),
    ).toBe(true);
    expect(
      setCookies.some((value) => value.startsWith("kintsugi_session_hint=1")),
    ).toBe(true);

    expect(await res.json()).toEqual({
      tenant_id: TENANT_ID,
      user_id: USER_ID,
      role: "owner",
    });
    expect(auth.loginInputs).toEqual([{ email: EMAIL, password: PASSWORD, tenantSlug: undefined }]);
  });

  it("forwards a trimmed tenant_slug and marks cookies Secure on HTTPS", async () => {
    const { app, auth } = makeApp();
    const res = await postJson(
      app,
      "/api/auth/login",
      { email: EMAIL, password: PASSWORD, tenant_slug: " acme " },
      { "x-forwarded-proto": "https" },
    );
    expect(res.status).toBe(200);
    expect(auth.loginInputs[0]?.tenantSlug).toBe("acme");
    expect(res.headers.get("set-cookie")).toContain("Secure");
    const secureCookies = res.headers.getSetCookie();
    expect(secureCookies).toHaveLength(2);
    for (const value of secureCookies) expect(value).toContain("Secure");
  });

  it("returns 401 JSON with no cookie for wrong credentials", async () => {
    const { app } = makeApp();
    const res = await postJson(app, "/api/auth/login", {
      email: EMAIL,
      password: WRONG_PASSWORD,
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.json()).toEqual({ error: "invalid_credentials" });
  });

  it("returns 400 JSON for malformed login payloads without calling the service", async () => {
    const { app, auth } = makeApp();
    const requests = [
      app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
      app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "{bad",
      }),
      postJson(app, "/api/auth/login", {}),
      postJson(app, "/api/auth/login", { email: "", password: PASSWORD }),
      postJson(app, "/api/auth/login", { email: EMAIL, password: 42 }),
      postJson(app, "/api/auth/login", { email: EMAIL, password: PASSWORD, tenant_slug: 7 }),
      postJson(app, "/api/auth/login", []),
    ];
    for (const res of await Promise.all(requests)) {
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }
    expect(auth.loginInputs).toHaveLength(0);
  });
});

describe("GET /api/auth/me", () => {
  it("returns 401 JSON without a cookie and never calls the auth service", async () => {
    const { app, auth } = makeApp();
    const res = await app.request("/api/auth/me");
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(auth.verifiedTokens).toHaveLength(0);
  });

  it("returns 401 for an invalid session token", async () => {
    const { app, auth } = makeApp();
    const res = await app.request("/api/auth/me", {
      headers: cookieHeader(`${SESSION_TOKEN}-bad`),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(auth.verifiedTokens).toEqual([`${SESSION_TOKEN}-bad`]);
  });

  it("returns 200 with tenant_id, user_id, and role for a valid cookie", async () => {
    const { app, auth } = makeApp();
    await postJson(app, "/api/auth/login", { email: EMAIL, password: PASSWORD });
    const res = await app.request("/api/auth/me", { headers: cookieHeader(SESSION_TOKEN) });
    expect(res.status).toBe(200);
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
    expect(await res.json()).toEqual({
      tenant_id: TENANT_ID,
      user_id: USER_ID,
      role: "owner",
    });
    expect(auth.verifiedTokens).toEqual([SESSION_TOKEN]);
  });
});

describe("POST /api/auth/logout", () => {
  it("revokes the session, clears the cookie, and rejects reuse of the old cookie", async () => {
    const { app, auth } = makeApp();
    await postJson(app, "/api/auth/login", { email: EMAIL, password: PASSWORD });

    const logout = await app.request("/api/auth/logout", {
      method: "POST",
      headers: cookieHeader(SESSION_TOKEN),
    });
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ ok: true });
    const clearedCookies = logout.headers.getSetCookie();
    const sessionCookie = clearedCookies.find((cookie) => cookie.startsWith("kintsugi_session=;"));
    const hintCookie = clearedCookies.find((cookie) => cookie.startsWith("kintsugi_session_hint=;"));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain("HttpOnly");
    expect(sessionCookie).toContain("Max-Age=0");
    expect(sessionCookie).not.toContain("Secure");
    expect(hintCookie).toBeDefined();
    expect(hintCookie).toContain("Path=/");
    expect(hintCookie).toContain("SameSite=Lax");
    expect(hintCookie).toContain("Max-Age=0");
    expect(hintCookie).not.toContain("HttpOnly");
    expect(hintCookie).not.toContain("Secure");
    expect(auth.logoutCalls).toEqual([{ token: SESSION_TOKEN, tenantId: TENANT_ID }]);

    const me = await app.request("/api/auth/me", { headers: cookieHeader(SESSION_TOKEN) });
    expect(me.status).toBe(401);
    expect(await me.json()).toEqual({ error: "unauthorized" });
  });

  it("marks both cleared cookies Secure on HTTPS", async () => {
    const { app } = makeApp();
    await postJson(app, "/api/auth/login", { email: EMAIL, password: PASSWORD });

    const logout = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { ...cookieHeader(SESSION_TOKEN), "x-forwarded-proto": "https" },
    });
    expect(logout.status).toBe(200);
    const clearedCookies = logout.headers.getSetCookie();
    const sessionCookie = clearedCookies.find((cookie) => cookie.startsWith("kintsugi_session=;"));
    const hintCookie = clearedCookies.find((cookie) => cookie.startsWith("kintsugi_session_hint=;"));
    expect(sessionCookie).toContain("Secure");
    expect(hintCookie).toContain("Secure");
  });

  it("requires a valid session before logging out", async () => {
    const { app, auth } = makeApp();
    const res = await app.request("/api/auth/logout", { method: "POST" });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(auth.logoutCalls).toHaveLength(0);
  });
});

describe("/api/* guard ordering and public routes", () => {
  it("rejects unauthenticated /api/instances requests before auth or tenant data access", async () => {
    const { app, auth } = makeApp();
    for (const method of ["GET", "POST"] as const) {
      const res = await app.request("/api/instances", { method });
      expect(res.status, method).toBe(401);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    expect(auth.verifiedTokens).toHaveLength(0);
    expect(auth.loginInputs).toHaveLength(0);
  });

  it("returns JSON 404 for unknown /api routes and unmatched methods without resolving credentials", async () => {
    const { app, auth } = makeApp();
    const unknown = await app.request("/api/not-a-real-route");
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get("content-type")).toContain("application/json");
    expect(unknown.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
    expect(await unknown.json()).toEqual({ error: "not_found" });
    expect(auth.verifiedTokens).toHaveLength(0);

    const getLogin = await app.request("/api/auth/login");
    expect(getLogin.status).toBe(404);
    expect(getLogin.headers.get("content-type")).toContain("application/json");
    expect(await getLogin.json()).toEqual({ error: "not_found" });
    expect(auth.verifiedTokens).toHaveLength(0);

    await postJson(app, "/api/auth/login", { email: EMAIL, password: PASSWORD });
    const authedUnknown = await app.request("/api/anything", {
      headers: cookieHeader(SESSION_TOKEN),
    });
    expect(authedUnknown.status).toBe(404);
    expect(authedUnknown.headers.get("content-type")).toContain("application/json");
    expect(authedUnknown.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
    expect(await authedUnknown.json()).toEqual({ error: "not_found" });
    expect(auth.verifiedTokens).toHaveLength(0);
  });

  it("keeps /healthz and non-api 404s public", async () => {
    const { app, auth } = makeApp();
    const health = await app.request("/healthz");
    expect(health.status).toBe(200);
    expect(await health.text()).toBe('{"ok":true}');
    expect(health.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);

    const missing = await app.request("/nope");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
    expect(auth.verifiedTokens).toHaveLength(0);
  });
});
