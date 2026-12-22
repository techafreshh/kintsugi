import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import {
  createLoginRateLimiter,
  createLogoutRateLimiter,
  DEFAULT_LOGIN_RATE_LIMIT,
  DEFAULT_LOGOUT_RATE_LIMIT,
} from "../apps/server/src/auth/rate-limit.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";

function fixture(parts: string[]): string {
  return parts.join("");
}

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const EMAIL = fixture(["rate", "limit@ex", "ample.test"]);
const PASSWORD = fixture(["pw", "-rate", "-ok"]);
const WRONG_PASSWORD = fixture(["pw", "-rate", "-no"]);
const SESSION_TOKEN = fixture(["tok", "en-rate", "-123"]);
const AUTH_CONTEXT: AuthContext = {
  tenantId: TENANT_ID,
  userId: USER_ID,
  role: "owner",
};

class FakeAuthService implements AuthService {
  readonly loginInputs: LoginInput[] = [];

  async login(input: LoginInput): Promise<LoginResult | null> {
    this.loginInputs.push(input);
    if (input.email.toLowerCase() !== EMAIL || input.password !== PASSWORD) return null;
    return {
      token: SESSION_TOKEN,
      expiresAt: new Date(Date.now() + 60_000),
      ttlSeconds: 604800,
      auth: AUTH_CONTEXT,
    };
  }

  async verifySession(): Promise<AuthContext | null> {
    return null;
  }

  async logout(): Promise<void> {}
}

class FakeLogoutAuthService implements AuthService {
  readonly verifiedTokens: string[] = [];
  readonly logoutCalls: Array<{ token: string; tenantId: string }> = [];

  async login(): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    this.verifiedTokens.push(token);
    return token === SESSION_TOKEN ? AUTH_CONTEXT : null;
  }

  async logout(token: string, tenantId: string): Promise<void> {
    this.logoutCalls.push({ token, tenantId });
  }
}

function makeClock(start = 1_700_000_000_000): {
  now: () => number;
  advance: (ms: number) => void;
} {
  let current = start;
  return {
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
  };
}

function postLogin(
  app: ReturnType<typeof createApp>,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

function postLoginRaw(
  app: ReturnType<typeof createApp>,
  body: string,
): Promise<Response> {
  return Promise.resolve(
    app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    }),
  );
}

function postLogout(
  app: ReturnType<typeof createApp>,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request("/api/auth/logout", {
      method: "POST",
      headers,
    }),
  );
}

describe("createLoginRateLimiter", () => {
  it("exports the documented defaults", () => {
    expect(DEFAULT_LOGIN_RATE_LIMIT).toEqual({
      windowMs: 15 * 60_000,
      maxIpAttempts: 10,
      maxAccountFailures: 5,
    });
  });

  it("blocks the sixth account failure with a retry-after hint and ignores email casing", () => {
    const clock = makeClock();
    const limiter = createLoginRateLimiter({ now: clock.now });

    for (let i = 0; i < 5; i += 1) {
      const decision = limiter.consume({ ip: "203.0.113.10", account: "user@example.test" });
      expect(decision.allowed).toBe(true);
      limiter.recordFailure({ ip: "203.0.113.10", account: "user@example.test" });
    }

    const blocked = limiter.consume({
      ip: "203.0.113.10",
      account: "  USER@Example.TEST ",
    });
    expect(blocked).toEqual({ allowed: false, retryAfterSeconds: 900 });
  });

  it("restores access after the window expires and blocked calls do not extend it", () => {
    const clock = makeClock();
    const limiter = createLoginRateLimiter({ now: clock.now });
    const attempt = { ip: "203.0.113.11", account: "user@example.test" };

    for (let i = 0; i < 5; i += 1) {
      limiter.consume(attempt);
      limiter.recordFailure(attempt);
    }

    clock.advance(14 * 60_000);
    expect(limiter.consume(attempt)).toEqual({ allowed: false, retryAfterSeconds: 60 });

    clock.advance(30_000);
    expect(limiter.consume(attempt)).toEqual({ allowed: false, retryAfterSeconds: 30 });

    clock.advance(30_000);
    expect(limiter.consume(attempt)).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });

  it("tracks distinct accounts independently", () => {
    const clock = makeClock();
    const limiter = createLoginRateLimiter({ now: clock.now });

    for (let i = 0; i < 5; i += 1) {
      limiter.consume({ ip: "203.0.113.12", account: "a@example.test" });
      limiter.recordFailure({ ip: "203.0.113.12", account: "a@example.test" });
    }

    expect(limiter.consume({ ip: "203.0.113.12", account: "a@example.test" }).allowed).toBe(false);
    expect(limiter.consume({ ip: "203.0.113.12", account: "b@example.test" }).allowed).toBe(true);
  });

  it("caps login requests per IP across distinct accounts", () => {
    const clock = makeClock();
    const limiter = createLoginRateLimiter({ now: clock.now });

    for (let i = 0; i < 10; i += 1) {
      expect(
        limiter.consume({ ip: "203.0.113.13", account: `user-${i}@example.test` }).allowed,
      ).toBe(true);
    }
    expect(
      limiter.consume({ ip: "203.0.113.13", account: "user-10@example.test" }),
    ).toEqual({ allowed: false, retryAfterSeconds: 900 });
  });

  it("clears account failures on success without refunding IP attempts", () => {
    const clock = makeClock();
    const limiter = createLoginRateLimiter({
      now: clock.now,
      maxIpAttempts: 5,
      maxAccountFailures: 2,
    });
    const attempt = { ip: "203.0.113.14", account: "user@example.test" };

    limiter.consume(attempt);
    limiter.recordFailure(attempt);
    limiter.recordSuccess(attempt);

    expect(limiter.consume(attempt).allowed).toBe(true);
    limiter.recordFailure(attempt);
    // The account is at 1/2 after the success cleared the first failure; a
    // missing clear would make this the second failure and block the request.
    expect(limiter.consume(attempt).allowed).toBe(true);

    limiter.consume(attempt);
    expect(limiter.consume(attempt).allowed).toBe(true);
    expect(limiter.consume(attempt)).toEqual({ allowed: false, retryAfterSeconds: 900 });
    expect(limiter.consume({ ip: "203.0.113.14", account: "other@example.test" }).allowed).toBe(
      false,
    );
  });

  it("evicts oldest buckets when the bucket cap is exceeded", () => {
    const clock = makeClock();
    const limiter = createLoginRateLimiter({ now: clock.now, maxBuckets: 2 });
    const attempt = { ip: "203.0.113.1", account: "a@example.test" };

    for (let i = 0; i < 5; i += 1) {
      limiter.consume(attempt);
      limiter.recordFailure(attempt);
    }
    expect(limiter.consume(attempt).allowed).toBe(false);

    limiter.consume({ ip: "203.0.113.2", account: "b@example.test" });
    limiter.consume({ ip: "203.0.113.3", account: "c@example.test" });

    // The least-recently inserted account bucket was evicted with its failures.
    expect(limiter.consume({ ip: "203.0.113.4", account: "a@example.test" }).allowed).toBe(true);
  });
});

describe("createLogoutRateLimiter", () => {
  it("exports the documented defaults", () => {
    expect(DEFAULT_LOGOUT_RATE_LIMIT).toEqual({
      windowMs: 15 * 60_000,
      maxIpRequests: 10,
    });
  });

  it("allows ten requests per IP then blocks with a retry-after hint until the window resets", () => {
    const clock = makeClock();
    const limiter = createLogoutRateLimiter({ now: clock.now });
    const attempt = { ip: "203.0.113.20" };

    for (let i = 0; i < 10; i += 1) {
      expect(limiter.consume(attempt)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    }
    expect(limiter.consume(attempt)).toEqual({ allowed: false, retryAfterSeconds: 900 });

    clock.advance(14 * 60_000);
    expect(limiter.consume(attempt)).toEqual({ allowed: false, retryAfterSeconds: 60 });
    // Blocked attempts do not extend the fixed window.
    clock.advance(30_000);
    expect(limiter.consume(attempt)).toEqual({ allowed: false, retryAfterSeconds: 30 });

    clock.advance(30_000);
    expect(limiter.consume(attempt)).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });

  it("tracks distinct IPs independently", () => {
    const clock = makeClock();
    const limiter = createLogoutRateLimiter({ now: clock.now });
    for (let i = 0; i < 10; i += 1) {
      expect(limiter.consume({ ip: "203.0.113.21" }).allowed).toBe(true);
    }
    expect(limiter.consume({ ip: "203.0.113.21" }).allowed).toBe(false);
    expect(limiter.consume({ ip: "203.0.113.22" })).toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
  });

  it("honors custom maxIpRequests and maxBuckets options", () => {
    const clock = makeClock();
    const limiter = createLogoutRateLimiter({
      now: clock.now,
      maxIpRequests: 2,
      maxBuckets: 2,
    });
    const attempt = { ip: "203.0.113.23" };
    expect(limiter.consume(attempt).allowed).toBe(true);
    expect(limiter.consume(attempt).allowed).toBe(true);
    expect(limiter.consume(attempt)).toEqual({ allowed: false, retryAfterSeconds: 900 });
    expect(limiter.consume({ ip: "203.0.113.24" }).allowed).toBe(true);
    expect(limiter.consume({ ip: "203.0.113.25" }).allowed).toBe(true);
    // Adding the third IP evicted the oldest bucket for 203.0.113.23.
    expect(limiter.consume(attempt).allowed).toBe(true);
  });
});

describe("login rate limiting route wiring", () => {
  it("attaches the throttle middleware directly on the login route line", () => {
    const source = readFileSync("apps/server/src/api/auth.ts", "utf8");
    const loginLine = source
      .split("\n")
      .find((line) => line.includes('app.post("/api/auth/login"'));
    expect(loginLine).toBeDefined();
    expect(loginLine).toMatch(
      /app\.post\("\/api\/auth\/login",\s*[A-Za-z0-9_]*rateLimit[A-Za-z0-9_]*\(/i,
    );
    expect(loginLine).toMatch(/rateLimit.*async\s*\(c\)/i);
  });
});

describe("logout rate limiting route wiring", () => {
  it("attaches the throttle middleware directly on the logout route line", () => {
    const source = readFileSync("apps/server/src/api/auth.ts", "utf8");
    const logoutLine = source
      .split("\n")
      .find((line) => line.includes('app.post("/api/auth/logout"'));
    expect(logoutLine).toBeDefined();
    expect(logoutLine).toMatch(
      /app\.post\("\/api\/auth\/logout",\s*[A-Za-z0-9_]*rateLimit[A-Za-z0-9_]*\(/i,
    );
    expect(logoutLine).toMatch(/rateLimit.*async\s*\(c\)/i);
  });
});

describe("login rate limiting over HTTP", () => {
  it("returns 429 with Retry-After and no cookie after five failed logins, then unblocks", async () => {
    const clock = makeClock();
    const auth = new FakeAuthService();
    const app = createApp({
      auth,
      loginRateLimiter: createLoginRateLimiter({ now: clock.now }),
    });

    for (let i = 0; i < 5; i += 1) {
      const res = await postLogin(app, { email: EMAIL, password: WRONG_PASSWORD });
      expect(res.status).toBe(401);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    expect(auth.loginInputs).toHaveLength(5);

    const blocked = await postLogin(app, { email: EMAIL, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("content-type")).toContain("application/json");
    expect(blocked.headers.get("set-cookie")).toBeNull();
    const retryAfter = blocked.headers.get("retry-after");
    expect(retryAfter).toMatch(/^\d+$/);
    expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    expect(auth.loginInputs).toHaveLength(5);

    clock.advance(15 * 60_000);
    const allowed = await postLogin(app, { email: EMAIL, password: PASSWORD });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("set-cookie")).toContain(`kintsugi_session=${SESSION_TOKEN}`);
    expect(auth.loginInputs).toHaveLength(6);
  });

  it("caps distinct-email attempts per IP even when X-Forwarded-For rotates", async () => {
    const clock = makeClock();
    const auth = new FakeAuthService();
    const app = createApp({
      auth,
      loginRateLimiter: createLoginRateLimiter({ now: clock.now }),
    });

    for (let i = 0; i < 10; i += 1) {
      const res = await postLogin(
        app,
        { email: `user-${i}@example.test`, password: WRONG_PASSWORD },
        { "x-forwarded-for": `198.51.100.${i + 1}` },
      );
      expect(res.status).toBe(401);
    }

    const blocked = await postLogin(
      app,
      { email: "user-11@example.test", password: WRONG_PASSWORD },
      { "x-forwarded-for": "198.51.100.200" },
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("set-cookie")).toBeNull();
    expect(blocked.headers.get("retry-after")).toBe("900");
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    expect(auth.loginInputs).toHaveLength(10);
  });

  it("rejects malformed login bodies with 400 without consuming the per-IP budget", async () => {
    const clock = makeClock();
    const auth = new FakeAuthService();
    const app = createApp({
      auth,
      loginRateLimiter: createLoginRateLimiter({ now: clock.now }),
    });

    const malformedBodies: unknown[] = [
      {},
      [],
      null,
      { email: "", password: PASSWORD },
      { email: EMAIL, password: "" },
      { email: 42, password: PASSWORD },
      { email: EMAIL, password: 42 },
      { email: EMAIL, password: PASSWORD, tenant_slug: 42 },
    ];
    for (let i = 0; i < 12; i += 1) {
      const res = await postLogin(app, malformedBodies[i % malformedBodies.length]);
      expect(res.status).toBe(400);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }
    const malformedJson = await postLoginRaw(app, "{not-json");
    expect(malformedJson.status).toBe(400);
    expect(malformedJson.headers.get("set-cookie")).toBeNull();
    expect(await malformedJson.json()).toEqual({ error: "invalid_request" });
    expect(auth.loginInputs).toHaveLength(0);

    for (let i = 0; i < 10; i += 1) {
      const res = await postLogin(app, {
        email: `user-${i}@example.test`,
        password: WRONG_PASSWORD,
      });
      expect(res.status).toBe(401);
    }
    const blocked = await postLogin(app, {
      email: "user-11@example.test",
      password: WRONG_PASSWORD,
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("set-cookie")).toBeNull();
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    expect(auth.loginInputs).toHaveLength(10);
  });

  it("keeps returning 400 for malformed bodies without spending a single IP attempt", async () => {
    const clock = makeClock();
    const auth = new FakeAuthService();
    const app = createApp({
      auth,
      loginRateLimiter: createLoginRateLimiter({ now: clock.now, maxIpAttempts: 1 }),
    });

    for (let i = 0; i < 3; i += 1) {
      const malformed = await postLogin(app, {});
      expect(malformed.status).toBe(400);
      expect(malformed.headers.get("set-cookie")).toBeNull();
      expect(await malformed.json()).toEqual({ error: "invalid_request" });
    }
    expect(auth.loginInputs).toHaveLength(0);

    const allowed = await postLogin(app, { email: EMAIL, password: PASSWORD });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("set-cookie")).toContain(`kintsugi_session=${SESSION_TOKEN}`);
    expect(auth.loginInputs).toHaveLength(1);
  });

  it("returns 400 for malformed bodies even after the IP budget is exhausted", async () => {
    const clock = makeClock();
    const auth = new FakeAuthService();
    const app = createApp({
      auth,
      loginRateLimiter: createLoginRateLimiter({ now: clock.now, maxIpAttempts: 1 }),
    });

    const exhausted = await postLogin(app, {
      email: "user@example.test",
      password: WRONG_PASSWORD,
    });
    expect(exhausted.status).toBe(401);

    const blocked = await postLogin(app, { email: EMAIL, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });

    const malformed = await postLogin(app, {});
    expect(malformed.status).toBe(400);
    expect(malformed.headers.get("set-cookie")).toBeNull();
    expect(malformed.headers.get("retry-after")).toBeNull();
    expect(await malformed.json()).toEqual({ error: "invalid_request" });

    const stillBlocked = await postLogin(app, { email: EMAIL, password: PASSWORD });
    expect(stillBlocked.status).toBe(429);
    expect(await stillBlocked.json()).toEqual({ error: "rate_limited" });
    expect(auth.loginInputs).toHaveLength(1);
  });

  it("installs the default limiter when no limiter is injected", async () => {
    const auth = new FakeAuthService();
    const app = createApp({ auth });

    for (let i = 0; i < 5; i += 1) {
      const res = await postLogin(app, { email: EMAIL, password: WRONG_PASSWORD });
      expect(res.status).toBe(401);
    }

    const blocked = await postLogin(app, { email: EMAIL, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("set-cookie")).toBeNull();
    expect(blocked.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    expect(auth.loginInputs).toHaveLength(5);
  });
});

describe("logout rate limiting over HTTP", () => {
  it("throttles unauthenticated logout attempts before the session guard and resets after the window", async () => {
    const clock = makeClock();
    const auth = new FakeLogoutAuthService();
    const app = createApp({
      auth,
      logoutRateLimiter: createLogoutRateLimiter({ now: clock.now }),
    });
    const headers = { cookie: "kintsugi_session=not-a-session" };

    for (let i = 0; i < 10; i += 1) {
      const res = await postLogout(app, headers);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    expect(auth.verifiedTokens).toHaveLength(10);

    const blocked = await postLogout(app, headers);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("content-type")).toContain("application/json");
    expect(blocked.headers.get("retry-after")).toBe("900");
    expect(blocked.headers.get("set-cookie")).toBeNull();
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    expect(auth.verifiedTokens).toHaveLength(10);

    clock.advance(15 * 60_000);
    const resumed = await postLogout(app, headers);
    expect(resumed.status).toBe(401);
    expect(await resumed.json()).toEqual({ error: "unauthorized" });
    expect(auth.verifiedTokens).toHaveLength(11);
  });

  it("installs the default logout limiter when no limiter is injected", async () => {
    const auth = new FakeLogoutAuthService();
    const app = createApp({ auth });

    for (let i = 0; i < 10; i += 1) {
      const res = await postLogout(app);
      expect(res.status).toBe(401);
    }
    const blocked = await postLogout(app);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("set-cookie")).toBeNull();
    expect(blocked.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    expect(auth.verifiedTokens).toHaveLength(0);
    expect(auth.logoutCalls).toHaveLength(0);
  });

  it("clears the cookie within budget and a blocked logout neither revokes nor clears", async () => {
    const clock = makeClock();
    const auth = new FakeLogoutAuthService();
    const app = createApp({
      auth,
      logoutRateLimiter: createLogoutRateLimiter({ now: clock.now }),
    });
    const cookie = { cookie: `kintsugi_session=${SESSION_TOKEN}` };

    const logout = await postLogout(app, cookie);
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ ok: true });
    const cleared = logout.headers.get("set-cookie") ?? "";
    expect(cleared).toContain("kintsugi_session=;");
    expect(cleared).toContain("Max-Age=0");
    expect(auth.logoutCalls).toEqual([{ token: SESSION_TOKEN, tenantId: TENANT_ID }]);
    expect(auth.verifiedTokens).toEqual([SESSION_TOKEN]);

    for (let i = 0; i < 9; i += 1) {
      const res = await postLogout(app);
      expect(res.status).toBe(401);
    }

    const blocked = await postLogout(app, cookie);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("set-cookie")).toBeNull();
    expect(blocked.headers.get("retry-after")).toBe("900");
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    expect(auth.logoutCalls).toHaveLength(1);
    expect(auth.verifiedTokens).toEqual([SESSION_TOKEN]);
  });
});
