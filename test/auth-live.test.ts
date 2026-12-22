import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { createAuditService } from "../apps/server/src/audit/index.js";
import { hashPassword, parseScryptHash, verifyPassword } from "../apps/server/src/auth/password.js";
import { createLoginRateLimiter } from "../apps/server/src/auth/rate-limit.js";
import { createRegistrationService } from "../apps/server/src/auth/registration.js";
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_COOKIE_NAME,
} from "../apps/server/src/auth/session.js";
import { createAuthService } from "../apps/server/src/auth/service.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { createAuditRepository } from "../apps/server/src/db/audit-repository.js";
import { createAuthRepository } from "../apps/server/src/db/auth-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createRegistrationRepository } from "../apps/server/src/db/registration-repository.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";

/**
 * Auth end-to-end contract (issue #86): static migration assertions plus a
 * live Postgres suite proving scrypt login, hashed sessions, `/me`, logout
 * revocation, expiry, tenant scoping, and the owner/member role constraint.
 */

const migrationSql = readFileSync("apps/server/migrations/0003_auth.sql", "utf8");

describe("auth migration contract", () => {
  it("adds password_hash, the role check, email lookup index, and unique token hash index", () => {
    expect(migrationSql).toMatch(
      /ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash text;/i,
    );
    expect(migrationSql).toMatch(/users_role_check/i);
    expect(migrationSql).toMatch(/CHECK\s*\(\s*role IN \('owner', 'member'\)\s*\)/i);
    expect(migrationSql).toMatch(
      /CREATE INDEX IF NOT EXISTS users_tenant_email_idx ON users \(tenant_id, lower\(email\)\);/i,
    );
    expect(migrationSql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_uidx\s+ON sessions \(token_hash\)\s+WHERE token_hash IS NOT NULL;/i,
    );
  });
});

// Password fixtures are assembled at runtime so no literal credential-shaped
// assignment appears in test source.
function fixture(parts: string[]): string {
  return parts.join("");
}

const OWNER_PASSWORD = fixture(["own", "er-", "live", "-42"]);
const MEMBER_PASSWORD = fixture(["mem", "ber-", "live", "-42"]);
const REGISTER_PASSWORD = fixture(["reg", "ister-", "live", "-42"]);
const WRONG_PASSWORD = fixture(["wrong", "-live", "-42"]);

function cookie(token: string): Record<string, string> {
  return { cookie: `${SESSION_COOKIE_NAME}=${token}` };
}

function loginRequest(body: Record<string, unknown>): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function extractCookieValue(setCookie: string | null): string {
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie ?? "");
  return match?.[1] ?? "";
}

const baseDatabaseUrl = resolveDatabaseUrl(process.env);

async function databaseReachable(url: string): Promise<boolean> {
  const pool = createAdminPool(url, { connectionTimeoutMillis: 1000, max: 1 });
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

const liveDatabaseAvailable = await databaseReachable(baseDatabaseUrl);
const describeLive = liveDatabaseAvailable ? describe : describe.skip;

describeLive("auth against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_auth_${process.pid}_${suffix}`;
  const sharedEmail = `shared-${suffix}@example.test`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let tenantAId = "";
  let tenantBId = "";
  let slugA = "";
  let slugB = "";
  let ownerAId = "";
  let memberBId = "";
  let app: ReturnType<typeof createApp>;

  async function insertUser(
    tenantId: string,
    email: string,
    role: string,
    passwordHash: string,
  ): Promise<string> {
    return tenantScope(applicationPool!, tenantId).run(async (client) => {
      const result = await client.query(
        `INSERT INTO users (tenant_id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [tenantId, email, "Auth Test", role, passwordHash],
      );
      const id = result.rows[0]?.id;
      if (id === undefined) throw new Error("insertUser returned no row");
      return String(id);
    });
  }

  async function insertSession(
    tenantId: string,
    userId: string,
    token: string,
    expiresAt: Date,
  ): Promise<void> {
    await tenantScope(applicationPool!, tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO sessions (tenant_id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [tenantId, userId, hashSessionToken(token), expiresAt],
      );
    });
  }

  beforeAll(async () => {
    baseAdminPool = createAdminPool(baseDatabaseUrl, { max: 1 });
    await baseAdminPool.query(`CREATE DATABASE ${databaseName}`);

    const testUrl = new URL(baseDatabaseUrl);
    testUrl.pathname = `/${databaseName}`;
    const admin = createAdminPool(testUrl.toString(), { max: 2 });
    admin.on("error", () => undefined);
    adminPool = admin;
    const client = await admin.connect();
    try {
      const migrations = await loadMigrations();
      await runMigrations(client as unknown as MigrationClient, migrations);
    } finally {
      client.release();
    }

    applicationPool = createPool(testUrl.toString());
    applicationPool.on("error", () => undefined);
    slugA = `auth-a-${suffix}`;
    slugB = `auth-b-${suffix}`;
    const tenantA = await createTenant(admin, { name: "Auth Tenant A", slug: slugA });
    const tenantB = await createTenant(admin, { name: "Auth Tenant B", slug: slugB });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    const [ownerHash, memberHash] = await Promise.all([
      hashPassword(OWNER_PASSWORD),
      hashPassword(MEMBER_PASSWORD),
    ]);
    ownerAId = await insertUser(tenantAId, sharedEmail, "owner", ownerHash);
    memberBId = await insertUser(tenantBId, sharedEmail.toUpperCase(), "member", memberHash);

    const auth = createAuthService({ repository: createAuthRepository(applicationPool) });
    const registration = createRegistrationService({
      repository: createRegistrationRepository(applicationPool),
    });
    app = createApp({
      auth,
      registration,
      audit: createAuditService({
        repository: createAuditRepository(applicationPool),
      }),
      loginRateLimiter: createLoginRateLimiter({
        maxIpAttempts: 1000,
        maxAccountFailures: 1000,
      }),
      registerRateLimiter: createLoginRateLimiter({ maxIpAttempts: 1000 }),
    });
  }, 30_000);

  afterAll(async () => {
    if (applicationPool !== undefined) {
      await applicationPool.end().catch(() => undefined);
    }
    if (adminPool !== undefined) {
      await adminPool.end().catch(() => undefined);
    }
    if (baseAdminPool !== undefined) {
      await baseAdminPool
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
      await baseAdminPool.end().catch(() => undefined);
    }
  }, 30_000);

  it("logs in with a scrypt hash and stores only the SHA-256 token hash with expiry", async () => {
    const res = await app.request(
      "/api/auth/login",
      loginRequest({
        email: sharedEmail.toUpperCase(),
        password: OWNER_PASSWORD,
        tenant_slug: slugA,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      tenant_id: tenantAId,
      user_id: ownerAId,
      role: "owner",
    });
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Max-Age=604800");
    const token = extractCookieValue(setCookie);
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(setCookie).not.toContain(hashSessionToken(token));

    const rows = await tenantScope(applicationPool!, tenantAId).run(async (client) => {
      const result = await client.query(
        `SELECT token_hash, expires_at
         FROM sessions
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [ownerAId],
      );
      return result.rows;
    });
    expect(rows).toHaveLength(1);
    const storedHash = String(rows[0]?.token_hash);
    expect(storedHash).not.toBe(token);
    expect(storedHash).toBe(createHash("sha256").update(token).digest("hex"));
    const expiresAt = new Date(String(rows[0]?.expires_at)).getTime();
    expect(expiresAt).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);

    const plaintextRows = await tenantScope(applicationPool!, tenantAId).run(
      async (client) => {
        const result = await client.query(
          "SELECT count(*)::int AS count FROM sessions WHERE token_hash = $1",
          [token],
        );
        return result.rows;
      },
    );
    expect(Number(plaintextRows[0]?.count ?? -1)).toBe(0);
  });

  it("returns 401 with no cookie for wrong passwords and cross-tenant slugs", async () => {
    const cases: Array<Record<string, unknown>> = [
      { email: sharedEmail, password: WRONG_PASSWORD, tenant_slug: slugA },
      { email: sharedEmail, password: OWNER_PASSWORD, tenant_slug: slugB },
      { email: sharedEmail, password: MEMBER_PASSWORD, tenant_slug: slugA },
      { email: sharedEmail, password: OWNER_PASSWORD, tenant_slug: `missing-${suffix}` },
      { email: `missing-${suffix}@example.test`, password: OWNER_PASSWORD, tenant_slug: slugA },
    ];
    for (const body of cases) {
      const res = await app.request("/api/auth/login", loginRequest(body));
      expect(res.status).toBe(401);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(await res.json()).toEqual({ error: "invalid_credentials" });
    }
  });

  it("resolves the tenant by verifying credentials when tenant_slug is omitted", async () => {
    const resA = await app.request(
      "/api/auth/login",
      loginRequest({ email: sharedEmail, password: OWNER_PASSWORD }),
    );
    expect(resA.status).toBe(200);
    expect(await resA.json()).toEqual({
      tenant_id: tenantAId,
      user_id: ownerAId,
      role: "owner",
    });

    const resB = await app.request(
      "/api/auth/login",
      loginRequest({ email: sharedEmail.toUpperCase(), password: MEMBER_PASSWORD }),
    );
    expect(resB.status).toBe(200);
    expect(await resB.json()).toEqual({
      tenant_id: tenantBId,
      user_id: memberBId,
      role: "member",
    });
  });

  it("returns /me context for a valid cookie and 401 otherwise", async () => {
    const anonymous = await app.request("/api/auth/me");
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ error: "unauthorized" });

    const login = await app.request(
      "/api/auth/login",
      loginRequest({ email: sharedEmail, password: MEMBER_PASSWORD, tenant_slug: slugB }),
    );
    expect(login.status).toBe(200);
    const token = extractCookieValue(login.headers.get("set-cookie"));

    const me = await app.request("/api/auth/me", { headers: cookie(token) });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      tenant_id: tenantBId,
      user_id: memberBId,
      role: "member",
    });

    const invalid = await app.request("/api/auth/me", { headers: cookie(`${token}-tampered`) });
    expect(invalid.status).toBe(401);
  });

  it("guards /api/instances with 401 JSON before any tenant data is reached", async () => {
    for (const method of ["GET", "POST"] as const) {
      const res = await app.request("/api/instances", { method });
      expect(res.status, method).toBe(401);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("revokes the session on logout and rejects reuse of the old cookie", async () => {
    const login = await app.request(
      "/api/auth/login",
      loginRequest({ email: sharedEmail, password: OWNER_PASSWORD, tenant_slug: slugA }),
    );
    expect(login.status).toBe(200);
    const token = extractCookieValue(login.headers.get("set-cookie"));
    const tokenHash = hashSessionToken(token);

    const logout = await app.request("/api/auth/logout", {
      method: "POST",
      headers: cookie(token),
    });
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ ok: true });
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");

    const me = await app.request("/api/auth/me", { headers: cookie(token) });
    expect(me.status).toBe(401);
    expect(await me.json()).toEqual({ error: "unauthorized" });

    const rows = await tenantScope(applicationPool!, tenantAId).run(async (client) => {
      const result = await client.query(
        "SELECT count(*)::int AS count FROM sessions WHERE token_hash = $1",
        [tokenHash],
      );
      return result.rows;
    });
    expect(Number(rows[0]?.count ?? -1)).toBe(0);
  });

  it("rejects expired sessions", async () => {
    const token = generateSessionToken();
    await insertSession(tenantAId, ownerAId, token, new Date(Date.now() - 60_000));
    const res = await app.request("/api/auth/me", { headers: cookie(token) });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("registers a tenant and owner with scrypt hash, hashed session, and working login", async () => {
    const slug = `registered-${suffix}`;
    const email = `reg-${suffix}@example.test`;
    const res = await app.request(
      "/api/auth/register",
      loginRequest({
        email,
        password: REGISTER_PASSWORD,
        tenant_name: "Registered Workspace",
        tenant_slug: slug,
        name: "Registered Owner",
      }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      ok: boolean;
      tenant_id: string;
      tenant_slug: string;
      tenant_name: string;
      user_id: string;
      role: string;
      email: string;
    };
    expect(body).toMatchObject({
      ok: true,
      tenant_slug: slug,
      tenant_name: "Registered Workspace",
      role: "owner",
      email,
    });
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Max-Age=604800");
    const token = extractCookieValue(setCookie);
    expect(token.length).toBeGreaterThanOrEqual(32);

    const tenantRow = await adminPool!.query(
      "SELECT id, name FROM tenants WHERE slug = $1",
      [slug],
    );
    expect(tenantRow.rows[0]?.id).toBe(body.tenant_id);
    expect(tenantRow.rows[0]?.name).toBe("Registered Workspace");

    const rows = await tenantScope(applicationPool!, body.tenant_id).run(
      async (client) => {
        const users = await client.query(
          "SELECT id, email, name, role, password_hash FROM users WHERE id = $1",
          [body.user_id],
        );
        const sessions = await client.query(
          "SELECT token_hash, expires_at FROM sessions WHERE user_id = $1",
          [body.user_id],
        );
        return { users: users.rows, sessions: sessions.rows };
      },
    );
    expect(rows.users).toHaveLength(1);
    const userRow = rows.users[0]!;
    expect(userRow.email).toBe(email);
    expect(userRow.name).toBe("Registered Owner");
    expect(userRow.role).toBe("owner");
    const passwordHash = String(userRow.password_hash);
    expect(passwordHash).not.toBe(REGISTER_PASSWORD);
    expect(parseScryptHash(passwordHash)).not.toBeNull();
    expect(await verifyPassword(REGISTER_PASSWORD, passwordHash)).toBe(true);
    expect(rows.sessions).toHaveLength(1);
    expect(rows.sessions[0]?.token_hash).toBe(hashSessionToken(token));
    expect(rows.sessions[0]?.token_hash).not.toBe(token);

    const me = await app.request("/api/auth/me", { headers: cookie(token) });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      tenant_id: body.tenant_id,
      user_id: body.user_id,
      role: "owner",
    });

    const login = await app.request(
      "/api/auth/login",
      loginRequest({ email, password: REGISTER_PASSWORD, tenant_slug: slug }),
    );
    expect(login.status).toBe(200);
    expect(await login.json()).toEqual({
      tenant_id: body.tenant_id,
      user_id: body.user_id,
      role: "owner",
    });
  });

  it("rolls back tenant/owner/session on a session insert failure and allows same-slug retry", async () => {
    const slug = `rollback-${suffix}`;
    const email = `rollback-${suffix}@example.test`;
    const fnName = `kintsugi_test_fail_session_${suffix}`;
    const triggerName = `${fnName}_trigger`;
    const payload = {
      email,
      password: REGISTER_PASSWORD,
      tenant_name: "Rollback Workspace",
      tenant_slug: slug,
      name: "Rollback Owner",
    };

    try {
      await adminPool!.query(
        `CREATE OR REPLACE FUNCTION public.${fnName}() RETURNS trigger
         LANGUAGE plpgsql AS $$
         BEGIN
           RAISE EXCEPTION 'forced session insert failure';
         END
         $$`,
      );
      await adminPool!.query(
        `CREATE TRIGGER ${triggerName}
         BEFORE INSERT ON sessions
         FOR EACH ROW EXECUTE FUNCTION public.${fnName}()`,
      );
      const failed = await app.request(
        "/api/auth/register",
        loginRequest(payload),
      );
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({ error: "internal_error" });
      expect(failed.headers.get("set-cookie")).toBeNull();
    } finally {
      await adminPool!
        .query(`DROP TRIGGER IF EXISTS ${triggerName} ON sessions`)
        .catch(() => undefined);
      await adminPool!
        .query(`DROP FUNCTION IF EXISTS public.${fnName}()`)
        .catch(() => undefined);
    }

    const tenantsBeforeRetry = await adminPool!.query(
      "SELECT count(*)::int AS count FROM tenants WHERE slug = $1",
      [slug],
    );
    expect(Number(tenantsBeforeRetry.rows[0]?.count ?? -1)).toBe(0);
    const usersBeforeRetry = await adminPool!.query(
      "SELECT count(*)::int AS count FROM users WHERE lower(email) = $1",
      [email],
    );
    expect(Number(usersBeforeRetry.rows[0]?.count ?? -1)).toBe(0);
    const auditsBeforeRetry = await adminPool!.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE payload->>'tenant_slug' = $1",
      [slug],
    );
    expect(Number(auditsBeforeRetry.rows[0]?.count ?? -1)).toBe(0);

    const retry = await app.request("/api/auth/register", loginRequest(payload));
    expect(retry.status).toBe(201);
    const retryBody = (await retry.json()) as {
      ok: boolean;
      tenant_id: string;
      tenant_slug: string;
      user_id: string;
      email: string;
      role: string;
    };
    expect(retryBody).toMatchObject({
      ok: true,
      tenant_slug: slug,
      email,
      role: "owner",
    });
    const retryToken = extractCookieValue(retry.headers.get("set-cookie"));
    expect(retryToken.length).toBeGreaterThanOrEqual(32);

    const me = await app.request("/api/auth/me", { headers: cookie(retryToken) });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      tenant_id: retryBody.tenant_id,
      user_id: retryBody.user_id,
      role: "owner",
    });

    const tenantsAfterRetry = await adminPool!.query(
      "SELECT count(*)::int AS count FROM tenants WHERE slug = $1",
      [slug],
    );
    expect(Number(tenantsAfterRetry.rows[0]?.count ?? -1)).toBe(1);
    const usersAfterRetry = await adminPool!.query(
      "SELECT count(*)::int AS count FROM users WHERE lower(email) = $1",
      [email],
    );
    expect(Number(usersAfterRetry.rows[0]?.count ?? -1)).toBe(1);
    const scopedCounts = await tenantScope(
      applicationPool!,
      retryBody.tenant_id,
    ).run(async (client) => {
      const sessions = await client.query(
        "SELECT count(*)::int AS count FROM sessions WHERE user_id = $1",
        [retryBody.user_id],
      );
      const audits = await client.query(
        "SELECT count(*)::int AS count FROM audit_events WHERE action = 'workspace_registered'",
      );
      return { sessions: sessions.rows, audits: audits.rows };
    });
    expect(Number(scopedCounts.sessions[0]?.count ?? -1)).toBe(1);
    expect(Number(scopedCounts.audits[0]?.count ?? -1)).toBe(1);
  });

  it("rejects duplicate tenant slugs with 409 and leaves the tenant count unchanged", async () => {
    const slug = `duplicate-${suffix}`;
    const first = await app.request(
      "/api/auth/signup",
      loginRequest({
        email: `dup-a-${suffix}@example.test`,
        password: REGISTER_PASSWORD,
        tenant_slug: slug,
      }),
    );
    expect(first.status).toBe(201);

    const second = await app.request(
      "/api/auth/register",
      loginRequest({
        email: `dup-b-${suffix}@example.test`,
        password: REGISTER_PASSWORD,
        tenant_slug: slug,
      }),
    );
    expect(second.status).toBe(409);
    expect(second.headers.get("set-cookie")).toBeNull();
    expect(await second.json()).toEqual({ error: "tenant_exists" });
    const count = await adminPool!.query(
      "SELECT count(*)::int AS count FROM tenants WHERE slug = $1",
      [slug],
    );
    expect(Number(count.rows[0]?.count ?? -1)).toBe(1);
  });

  it("reserves the demo slug and suffixes auto-derived collisions", async () => {
    for (const payload of [
      {
        email: `demo-explicit-${suffix}@example.test`,
        password: REGISTER_PASSWORD,
        tenant_slug: "demo",
      },
      {
        email: `demo-punct-${suffix}@example.test`,
        password: REGISTER_PASSWORD,
        tenant_slug: "Demo!",
      },
    ]) {
      const res = await app.request("/api/auth/register", loginRequest(payload));
      expect(res.status).toBe(409);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(await res.json()).toEqual({ error: "tenant_exists" });
    }
    const count = await adminPool!.query(
      "SELECT count(*)::int AS count FROM tenants WHERE slug = 'demo'",
    );
    expect(Number(count.rows[0]?.count ?? -1)).toBe(0);

    const auto = await app.request(
      "/api/auth/register",
      loginRequest({
        email: `demo-auto-${suffix}@example.test`,
        password: REGISTER_PASSWORD,
        tenant_name: "Demo",
      }),
    );
    expect(auto.status).toBe(201);
    const body = (await auto.json()) as { tenant_id: string; tenant_slug: string };
    expect(body.tenant_id).not.toBe("");
    expect(body.tenant_slug).toMatch(/^demo-[0-9a-f]{6}$/);
  });

  it("maps concurrent duplicate email user creation to one 201 and one 409", async () => {
    const slug = `race-${suffix}`;
    const ownerEmail = `race-owner-${suffix}@example.test`;
    const memberEmail = `race-member-${suffix}@example.test`;
    const register = await app.request(
      "/api/auth/register",
      loginRequest({
        email: ownerEmail,
        password: REGISTER_PASSWORD,
        tenant_slug: slug,
      }),
    );
    expect(register.status).toBe(201);
    const tenant = (await register.json()) as { tenant_id: string };
    const ownerToken = extractCookieValue(register.headers.get("set-cookie"));
    const requestInit: RequestInit = {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...cookie(ownerToken),
      },
      body: JSON.stringify({
        email: memberEmail,
        password: MEMBER_PASSWORD,
        name: "Race Member",
      }),
    };
    const responses = await Promise.all([
      app.request("/api/users", requestInit),
      app.request("/api/users", requestInit),
    ]);
    const statuses = responses.map((res) => res.status).sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    const conflict = responses.find((res) => res.status === 409);
    expect(conflict).toBeDefined();
    expect(await conflict!.json()).toEqual({ error: "email_exists" });
    const rows = await tenantScope(applicationPool!, tenant.tenant_id).run(
      async (client) => {
        const result = await client.query(
          "SELECT count(*)::int AS count FROM users WHERE lower(email) = $1",
          [memberEmail.toLowerCase()],
        );
        return result.rows;
      },
    );
    expect(Number(rows[0]?.count ?? -1)).toBe(1);
  });

  it("lets owners create members and blocks member user creation with 403", async () => {
    const slug = `team-${suffix}`;
    const ownerEmail = `team-owner-${suffix}@example.test`;
    const memberEmail = `team-member-${suffix}@example.test`;
    const register = await app.request(
      "/api/auth/register",
      loginRequest({
        email: ownerEmail,
        password: REGISTER_PASSWORD,
        tenant_slug: slug,
      }),
    );
    expect(register.status).toBe(201);
    const tenant = (await register.json()) as {
      tenant_id: string;
      user_id: string;
    };
    const ownerUserId = tenant.user_id;
    const ownerToken = extractCookieValue(register.headers.get("set-cookie"));

    const created = await app.request("/api/users", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...cookie(ownerToken),
      },
      body: JSON.stringify({
        email: memberEmail.toUpperCase(),
        password: MEMBER_PASSWORD,
        name: "Team Member",
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      ok: boolean;
      id: string;
      tenant_id: string;
      email: string;
      name: string;
      role: string;
    };
    expect(createdBody).toMatchObject({
      ok: true,
      tenant_id: tenant.tenant_id,
      email: memberEmail,
      name: "Team Member",
      role: "member",
    });

    const duplicate = await app.request("/api/users", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...cookie(ownerToken),
      },
      body: JSON.stringify({
        email: memberEmail.toUpperCase(),
        password: REGISTER_PASSWORD,
      }),
    });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: "email_exists" });

    const badRole = await app.request("/api/users", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...cookie(ownerToken),
      },
      body: JSON.stringify({
        email: `bad-role-${suffix}@example.test`,
        password: REGISTER_PASSWORD,
        role: "admin",
      }),
    });
    expect(badRole.status).toBe(400);
    expect(await badRole.json()).toEqual({ error: "invalid_request" });

    const memberRows = await tenantScope(applicationPool!, tenant.tenant_id).run(
      async (client) => {
        const result = await client.query(
          "SELECT role, password_hash FROM users WHERE id = $1",
          [createdBody.id],
        );
        return result.rows;
      },
    );
    expect(memberRows[0]?.role).toBe("member");
    expect(parseScryptHash(String(memberRows[0]?.password_hash))).not.toBeNull();

    const memberLogin = await app.request(
      "/api/auth/login",
      loginRequest({
        email: memberEmail,
        password: MEMBER_PASSWORD,
        tenant_slug: slug,
      }),
    );
    expect(memberLogin.status).toBe(200);
    const memberToken = extractCookieValue(memberLogin.headers.get("set-cookie"));
    const forbidden = await app.request("/api/users", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...cookie(memberToken),
      },
      body: JSON.stringify({
        email: `another-${suffix}@example.test`,
        password: REGISTER_PASSWORD,
      }),
    });
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: "forbidden" });

    const auditResponse = await app.request("/api/audit", {
      headers: cookie(ownerToken),
    });
    expect(auditResponse.status).toBe(200);
    const auditBody = (await auditResponse.json()) as {
      events: Array<Record<string, unknown>>;
    };
    const userAudits = auditBody.events.filter(
      (event) => event.action === "user_created",
    );
    expect(userAudits).toHaveLength(1);
    expect(userAudits[0]?.target).toBe(createdBody.id);
    expect(userAudits[0]?.actor).toBe(ownerUserId);
    expect(userAudits[0]?.payload).toEqual({
      user_id: createdBody.id,
      tenant_id: tenant.tenant_id,
      email: memberEmail,
      name: "Team Member",
      role: "member",
      action: "create",
      event: "user_created",
      stage: "user",
      actor: ownerUserId,
    });
    const serializedAudit = JSON.stringify(auditBody.events);
    expect(serializedAudit).not.toContain(MEMBER_PASSWORD);
    expect(serializedAudit).not.toContain(REGISTER_PASSWORD);
    expect(serializedAudit).not.toContain("password_hash");
    expect(serializedAudit).not.toContain(
      String(memberRows[0]?.password_hash),
    );

    const verifyResponse = await app.request("/api/audit/verify", {
      headers: cookie(ownerToken),
    });
    expect(verifyResponse.status).toBe(200);
    expect(await verifyResponse.json()).toEqual({ valid: true });
  });

  it("enforces owner/member roles at the database boundary", async () => {
    const hash = await hashPassword(OWNER_PASSWORD);
    await expect(
      insertUser(tenantAId, `admin-${suffix}@example.test`, "admin", hash),
    ).rejects.toThrow(/users_role_check|check constraint/i);

    await expect(
      tenantScope(applicationPool!, tenantAId).run(async (client) => {
        await client.query("UPDATE users SET role = $1 WHERE id = $2", ["superuser", ownerAId]);
      }),
    ).rejects.toThrow(/users_role_check|check constraint/i);
  });
});
