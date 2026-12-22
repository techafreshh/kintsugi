import { describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";
import { createApp } from "../apps/server/src/app.js";
import { createLoginRateLimiter } from "../apps/server/src/auth/rate-limit.js";
import type {
  CreateUserInput,
  CreateUserOutcome,
  RegisterInput,
  RegisterOutcome,
  RegistrationService,
} from "../apps/server/src/auth/registration.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";

/** Account HTTP contract (issue #341): registration aliases and owner users. */

function fixture(parts: string[]): string {
  return parts.join("");
}

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const MEMBER_ID = "33333333-3333-4333-8333-333333333333";
const EMAIL = fixture(["own", "er@ex", "ample.test"]);
const MEMBER_EMAIL = fixture(["mem", "ber@ex", "ample.test"]);
const PASSWORD = fixture(["reg", "-api", "-ok"]);
const TOKEN = fixture(["reg", "-token", "-123"]);
const OWNER_TOKEN = fixture(["owner", "-token", "-123"]);
const MEMBER_TOKEN = fixture(["member", "-token", "-123"]);
const OWNER_CONTEXT: AuthContext = {
  tenantId: TENANT_ID,
  userId: USER_ID,
  role: "owner",
};
const MEMBER_CONTEXT: AuthContext = {
  tenantId: TENANT_ID,
  userId: USER_ID,
  role: "member",
};

class FakeAuthService implements AuthService {
  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    if (token === OWNER_TOKEN) return OWNER_CONTEXT;
    if (token === MEMBER_TOKEN) return MEMBER_CONTEXT;
    return null;
  }

  async logout(): Promise<void> {}
}

function createdRegisterOutcome(): RegisterOutcome {
  return {
    status: "created",
    result: {
      token: TOKEN,
      expiresAt: new Date("2026-04-08T10:00:00.000Z"),
      ttlSeconds: 604800,
      tenant: { id: TENANT_ID, name: "Acme", slug: "acme" },
      user: { id: USER_ID, email: EMAIL, name: "Owner", role: "owner" },
    },
  };
}

function createdUserOutcome(): CreateUserOutcome {
  return {
    status: "created",
    user: {
      id: MEMBER_ID,
      tenantId: TENANT_ID,
      email: MEMBER_EMAIL,
      name: "Member",
      role: "member",
    },
  };
}

class FakeRegistrationService implements RegistrationService {
  readonly registerInputs: RegisterInput[] = [];
  readonly createUserInputs: CreateUserInput[] = [];
  registerOutcome: RegisterOutcome = createdRegisterOutcome();
  createUserOutcome: CreateUserOutcome = createdUserOutcome();

  async register(input: RegisterInput): Promise<RegisterOutcome> {
    this.registerInputs.push(input);
    return this.registerOutcome;
  }

  async createUser(input: CreateUserInput): Promise<CreateUserOutcome> {
    this.createUserInputs.push(input);
    return this.createUserOutcome;
  }
}

function makeApp(options: { registerRateLimiter?: ReturnType<typeof createLoginRateLimiter> } = {}) {
  const auth = new FakeAuthService();
  const registration = new FakeRegistrationService();
  const app = createApp({
    auth,
    registration,
    registerRateLimiter: options.registerRateLimiter,
  });
  return { app, auth, registration };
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

describe("POST /api/auth/register", () => {
  it("returns 201 with session cookie, tenant/user JSON, CSP, and forwarded trimmed input", async () => {
    const { app, registration } = makeApp();
    const res = await postJson(app, "/api/auth/register", {
      email: " owner@example.test ",
      password: PASSWORD,
      name: " Owner ",
      tenant_name: " Acme ",
      tenant_slug: " Acme ",
    });
    expect(res.status).toBe(201);
    expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    const cookieHeader = res.headers.get("set-cookie") ?? "";
    expect(cookieHeader).toContain(`kintsugi_session=${TOKEN}`);
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("Path=/");
    expect(cookieHeader).toContain("SameSite=Lax");
    expect(cookieHeader).toContain("Max-Age=604800");
    expect(cookieHeader).not.toContain("Secure");
    const setCookies = res.headers.getSetCookie();
    expect(setCookies).toHaveLength(2);
    expect(
      setCookies.some((value) => value.startsWith(`kintsugi_session=${TOKEN}`)),
    ).toBe(true);
    expect(
      setCookies.some((value) => value.startsWith("kintsugi_session_hint=1")),
    ).toBe(true);
    expect(await res.json()).toEqual({
      ok: true,
      tenant_id: TENANT_ID,
      tenant_slug: "acme",
      tenant_name: "Acme",
      user_id: USER_ID,
      role: "owner",
      email: EMAIL,
    });
    expect(registration.registerInputs).toEqual([
      {
        email: "owner@example.test",
        password: PASSWORD,
        name: "Owner",
        tenantName: "Acme",
        tenantSlug: "Acme",
      },
    ]);
  });

  it("accepts the /api/auth/signup alias, field aliases, and marks Secure cookies on HTTPS", async () => {
    const { app, registration } = makeApp();
    const res = await postJson(
      app,
      "/api/auth/signup",
      {
        username: "owner@example.test",
        password: PASSWORD,
        full_name: "Owner",
        workspace_name: "Acme",
        slug: "acme",
      },
      { "x-forwarded-proto": "https" },
    );
    expect(res.status).toBe(201);
    expect(res.headers.get("set-cookie")).toContain("Secure");
    const secureCookies = res.headers.getSetCookie();
    expect(secureCookies).toHaveLength(2);
    for (const value of secureCookies) expect(value).toContain("Secure");
    expect(registration.registerInputs).toEqual([
      {
        email: "owner@example.test",
        password: PASSWORD,
        name: "Owner",
        tenantName: "Acme",
        tenantSlug: "acme",
      },
    ]);
  });

  it("maps invalid payloads to 400 without calling the service", async () => {
    const { app, registration } = makeApp();
    const responses = await Promise.all([
      app.request("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
      app.request("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "[]",
      }),
      postJson(app, "/api/auth/register", {}),
      postJson(app, "/api/auth/register", { email: EMAIL }),
      postJson(app, "/api/auth/register", { email: EMAIL, password: "" }),
      postJson(app, "/api/auth/register", { email: EMAIL, password: 42 }),
      postJson(app, "/api/auth/register", {
        email: EMAIL,
        password: PASSWORD,
        tenant_name: 9,
      }),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }
    expect(registration.registerInputs).toHaveLength(0);
  });

  it("maps service invalid_input to 400 and slug_taken to 409 without a cookie", async () => {
    const { app, registration } = makeApp();
    registration.registerOutcome = { status: "invalid_input" };
    const invalid = await postJson(app, "/api/auth/register", {
      email: EMAIL,
      password: PASSWORD,
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid_request" });

    registration.registerOutcome = { status: "slug_taken" };
    const conflict = await postJson(app, "/api/auth/register", {
      email: EMAIL,
      password: PASSWORD,
      tenant_slug: "acme",
    });
    expect(conflict.status).toBe(409);
    expect(conflict.headers.get("set-cookie")).toBeNull();
    expect(await conflict.json()).toEqual({ error: "tenant_exists" });
  });

  it("throttles registration per IP with 429 and Retry-After", async () => {
    const limiter = createLoginRateLimiter({ windowMs: 60_000, maxIpAttempts: 2 });
    const { app, registration } = makeApp({ registerRateLimiter: limiter });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const allowed = await postJson(app, "/api/auth/register", {
        email: EMAIL,
        password: PASSWORD,
      });
      expect(allowed.status).toBe(201);
    }
    const limited = await postJson(app, "/api/auth/register", {
      email: EMAIL,
      password: PASSWORD,
    });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await limited.json()).toEqual({ error: "rate_limited" });
    expect(registration.registerInputs).toHaveLength(2);
  });
});

describe("POST /api/users", () => {
  it("requires a session (401) and an owner role (403) before parsing", async () => {
    const { app, registration } = makeApp();
    const anonymous = await postJson(app, "/api/users", {
      email: MEMBER_EMAIL,
      password: PASSWORD,
    });
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ error: "unauthorized" });

    const member = await postJson(
      app,
      "/api/users",
      { email: MEMBER_EMAIL, password: PASSWORD },
      { cookie: `kintsugi_session=${MEMBER_TOKEN}` },
    );
    expect(member.status).toBe(403);
    expect(await member.json()).toEqual({ error: "forbidden" });
    expect(registration.createUserInputs).toHaveLength(0);
  });

  it("lets an owner create a user and shapes the 201 response", async () => {
    const { app, registration } = makeApp();
    const res = await postJson(
      app,
      "/api/users",
      {
        email: " member@example.test ",
        password: PASSWORD,
        name: " Member ",
      },
      { cookie: `kintsugi_session=${OWNER_TOKEN}` },
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      ok: true,
      id: MEMBER_ID,
      tenant_id: TENANT_ID,
      email: MEMBER_EMAIL,
      name: "Member",
      role: "member",
    });
    expect(registration.createUserInputs).toEqual([
      {
        tenantId: TENANT_ID,
        email: "member@example.test",
        password: PASSWORD,
        name: "Member",
        role: null,
        actor: USER_ID,
      },
    ]);
  });

  it("maps malformed input, invalid role, and duplicate email outcomes", async () => {
    const owner = { cookie: `kintsugi_session=${OWNER_TOKEN}` };
    const { app, registration } = makeApp();
    const malformed = await app.request("/api/users", {
      method: "POST",
      headers: { "content-type": "application/json", ...owner },
      body: "{bad",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "invalid_request" });

    const missing = await postJson(app, "/api/users", { email: EMAIL }, owner);
    expect(missing.status).toBe(400);

    registration.createUserOutcome = { status: "invalid_input" };
    const invalid = await postJson(
      app,
      "/api/users",
      { email: EMAIL, password: PASSWORD, role: "admin" },
      owner,
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid_request" });

    registration.createUserOutcome = { status: "duplicate_email" };
    const duplicate = await postJson(
      app,
      "/api/users",
      { email: EMAIL, password: PASSWORD },
      owner,
    );
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: "email_exists" });
  });
});
