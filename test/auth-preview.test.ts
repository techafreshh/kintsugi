import { describe, expect, it } from "vitest";
import {
  DEMO_PREVIEW_COOKIE_NAME,
  DEMO_PREVIEW_COOKIE_VALUE,
  demoPreviewClearSetCookie,
  demoPreviewSetCookie,
  hasDemoPreviewCookie,
  isDemoPreviewEntryPath,
} from "@kintsugi/shared";
import { createApp } from "../apps/server/src/app.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import type {
  CreateUserInput,
  CreateUserOutcome,
  RegisterInput,
  RegisterOutcome,
  RegistrationService,
} from "../apps/server/src/auth/registration.js";
import {
  DEMO_PREVIEW_USER_ID,
  DEMO_TENANT_ID,
} from "../apps/server/src/demo/ids.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";

function fixture(parts: string[]): string {
  return parts.join("");
}

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const EMAIL = fixture(["own", "er@ex", "ample.test"]);
const PASSWORD = fixture(["pw", "-pre", "view-ok"]);
const REAL_TOKEN = fixture(["real", "-tok", "en-123"]);
const REGISTER_TOKEN = fixture(["reg", "-tok", "en-123"]);
const REAL_CONTEXT: AuthContext = {
  tenantId: TENANT_ID,
  userId: USER_ID,
  role: "owner",
};

class FakeAuthService implements AuthService {
  readonly verifiedTokens: string[] = [];
  readonly logoutCalls: Array<{ token: string; tenantId: string }> = [];

  async login(input: LoginInput): Promise<LoginResult | null> {
    if (input.email.toLowerCase() !== EMAIL || input.password !== PASSWORD) {
      return null;
    }
    return {
      token: REAL_TOKEN,
      expiresAt: new Date(Date.now() + 60_000),
      ttlSeconds: 604800,
      auth: REAL_CONTEXT,
    };
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    this.verifiedTokens.push(token);
    return token === REAL_TOKEN ? REAL_CONTEXT : null;
  }

  async logout(token: string, tenantId: string): Promise<void> {
    this.logoutCalls.push({ token, tenantId });
  }
}

class FakeRegistrationService implements RegistrationService {
  readonly registerInputs: RegisterInput[] = [];

  async register(input: RegisterInput): Promise<RegisterOutcome> {
    this.registerInputs.push(input);
    return {
      status: "created",
      result: {
        token: REGISTER_TOKEN,
        expiresAt: new Date(Date.now() + 60_000),
        ttlSeconds: 604800,
        tenant: { id: TENANT_ID, name: "Acme", slug: "acme" },
        user: {
          id: USER_ID,
          email: input.email.toLowerCase(),
          name: input.name ?? "Owner",
          role: "owner",
        },
      },
    };
  }

  async createUser(_input: CreateUserInput): Promise<CreateUserOutcome> {
    return { status: "invalid_input" };
  }
}

const instancesStub: InstanceService = {
  async create() {
    throw new Error("unused");
  },
  async list() {
    return [];
  },
  async get() {
    return null;
  },
  async rotateKey() {
    return null;
  },
  async disconnect() {
    return null;
  },
  async authenticateHook() {
    return { status: "not_found" as const };
  },
};

function makeApp() {
  const auth = new FakeAuthService();
  const registration = new FakeRegistrationService();
  const app = createApp({ auth, registration, instances: instancesStub });
  return { app, auth, registration };
}

function previewCookieHeader(extra: string[] = []): string {
  return [
    ...extra,
    `${DEMO_PREVIEW_COOKIE_NAME}=${DEMO_PREVIEW_COOKIE_VALUE}`,
  ].join("; ");
}

describe("shared demo preview cookie and entry route contract", () => {
  it("detects the preview cookie independently from session and hint cookies", () => {
    expect(hasDemoPreviewCookie(null)).toBe(false);
    expect(hasDemoPreviewCookie("")).toBe(false);
    expect(hasDemoPreviewCookie("theme=dark")).toBe(false);
    expect(hasDemoPreviewCookie(`${DEMO_PREVIEW_COOKIE_NAME}=`)).toBe(false);
    expect(hasDemoPreviewCookie(`other_${DEMO_PREVIEW_COOKIE_NAME}=1`)).toBe(
      false,
    );
    expect(
      hasDemoPreviewCookie(
        `theme=dark; kintsugi_session_hint=1; ${DEMO_PREVIEW_COOKIE_NAME}=1`,
      ),
    ).toBe(true);
  });

  it("formats the HttpOnly preview cookie with and without Secure", () => {
    const plain = demoPreviewSetCookie();
    expect(plain).toContain(`${DEMO_PREVIEW_COOKIE_NAME}=1`);
    expect(plain).toContain("HttpOnly");
    expect(plain).toContain("Path=/");
    expect(plain).toContain("SameSite=Lax");
    expect(plain).toContain("Max-Age=604800");
    expect(plain).not.toContain("Secure");
    expect(demoPreviewSetCookie(true)).toContain("Secure");

    const cleared = demoPreviewClearSetCookie();
    expect(cleared).toContain(`${DEMO_PREVIEW_COOKIE_NAME}=;`);
    expect(cleared).toContain("HttpOnly");
    expect(cleared).toContain("Path=/");
    expect(cleared).toContain("SameSite=Lax");
    expect(cleared).toContain("Max-Age=0");
    expect(cleared).not.toContain("Secure");
    expect(demoPreviewClearSetCookie(true)).toContain("Secure");
  });

  it("allows only the public preview entry pages to start preview mode", () => {
    for (const pathname of ["/", "/demo", "/demo/"]) {
      expect(isDemoPreviewEntryPath(pathname), pathname).toBe(true);
    }
    for (const pathname of [
      "",
      "/app",
      "/bench",
      "/docs",
      "/login",
      "/demo/index.html",
      "/demo/failures",
      "//",
    ]) {
      expect(isDemoPreviewEntryPath(pathname), pathname).toBe(false);
    }
  });
});

describe("/api demo preview identity", () => {
  it("resolves the preview cookie to the fixed read-only demo tenant", async () => {
    const { app, auth } = makeApp();
    const res = await app.request("/api/auth/me", {
      headers: { cookie: previewCookieHeader(["theme=dark"]) },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      tenant_id: DEMO_TENANT_ID,
      user_id: DEMO_PREVIEW_USER_ID,
      role: "member",
      preview: true,
    });
    expect(auth.verifiedTokens).toEqual([]);

    const instances = await app.request("/api/instances", {
      headers: { cookie: previewCookieHeader() },
    });
    expect(instances.status).toBe(200);
    expect(await instances.json()).toEqual({ instances: [] });
  });

  it("returns JSON 404 for unknown /api routes with the preview cookie", async () => {
    const { app, auth } = makeApp();
    const res = await app.request("/api/not-a-real-route", {
      headers: { cookie: previewCookieHeader() },
    });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(auth.verifiedTokens).toEqual([]);
  });

  it("lets a real session win and never downgrades an invalid token to preview", async () => {
    const { app, auth } = makeApp();
    const real = await app.request("/api/auth/me", {
      headers: {
        cookie: previewCookieHeader([
          `kintsugi_session=${REAL_TOKEN}`,
        ]),
      },
    });
    expect(real.status).toBe(200);
    expect(await real.json()).toEqual({
      tenant_id: TENANT_ID,
      user_id: USER_ID,
      role: "owner",
    });
    expect(auth.verifiedTokens).toEqual([REAL_TOKEN]);

    const invalid = await app.request("/api/auth/me", {
      headers: {
        cookie: previewCookieHeader(["kintsugi_session=expired-token"]),
      },
    });
    expect(invalid.status).toBe(401);
    expect(await invalid.json()).toEqual({ error: "unauthorized" });
    expect(auth.verifiedTokens).toEqual([REAL_TOKEN, "expired-token"]);
  });

  it("refuses every preview mutation with 403 demo_read_only", async () => {
    const { app } = makeApp();
    for (const [method, path] of [
      ["POST", "/api/instances"],
      ["DELETE", "/api/instances/any-id"],
      ["POST", "/api/users"],
    ] as const) {
      const res = await app.request(path, {
        method,
        headers: { cookie: previewCookieHeader() },
      });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json(), `${method} ${path}`).toEqual({
        error: "demo_read_only",
      });
    }
  });

  it("accepts preview logout and clears session, hint, and preview cookies", async () => {
    const { app, auth } = makeApp();
    const res = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { cookie: previewCookieHeader(), "x-forwarded-proto": "https" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(auth.logoutCalls).toEqual([]);

    const cookies = res.headers.getSetCookie();
    const session = cookies.find((value) =>
      value.startsWith("kintsugi_session=;"),
    );
    const hint = cookies.find((value) =>
      value.startsWith("kintsugi_session_hint=;"),
    );
    const preview = cookies.find((value) =>
      value.startsWith(`${DEMO_PREVIEW_COOKIE_NAME}=;`),
    );
    expect(session).toContain("Secure");
    expect(hint).toContain("Secure");
    expect(preview).toContain("Secure");
    expect(preview).toContain("HttpOnly");
    expect(preview).toContain("Max-Age=0");
    expect(cookies).toHaveLength(3);
  });

  it("clears a stale preview cookie on successful login without changing normal logins", async () => {
    const { app } = makeApp();
    const previewLogin = await app.request("/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: previewCookieHeader(),
      },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    expect(previewLogin.status).toBe(200);
    const previewCookies = previewLogin.headers.getSetCookie();
    expect(previewCookies).toHaveLength(3);
    expect(
      previewCookies.some((value) =>
        value.startsWith(`${DEMO_PREVIEW_COOKIE_NAME}=;`),
      ),
    ).toBe(true);

    const normalLogin = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    expect(normalLogin.status).toBe(200);
    const normalCookies = normalLogin.headers.getSetCookie();
    expect(normalCookies).toHaveLength(2);
    expect(
      normalCookies.some((value) => value.startsWith(DEMO_PREVIEW_COOKIE_NAME)),
    ).toBe(false);
  });

  it("clears a stale preview cookie on successful registration", async () => {
    const { app, registration } = makeApp();
    const res = await app.request("/api/auth/register", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: previewCookieHeader(),
      },
      body: JSON.stringify({
        email: EMAIL,
        password: PASSWORD,
        tenant_name: "Acme",
        tenant_slug: "acme",
      }),
    });
    expect(res.status).toBe(201);
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(3);
    expect(
      cookies.some((value) => value.startsWith(`${DEMO_PREVIEW_COOKIE_NAME}=;`)),
    ).toBe(true);
    expect(registration.registerInputs).toHaveLength(1);
  });
});
