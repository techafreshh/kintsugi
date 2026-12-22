import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createRegistrationService,
  deriveTenantName,
  normalizeEmail,
  slugify,
  type CreateTenantOwnerOutcome,
  type CreateUserRecordOutcome,
  type NewTenantOwner,
  type NewTenantUser,
  type RegistrationRepository,
} from "../apps/server/src/auth/registration.js";
import {
  createRegistrationRepository,
  type RegistrationDbPool,
} from "../apps/server/src/db/registration-repository.js";
import {
  hashSessionToken,
  SESSION_TTL_SECONDS,
} from "../apps/server/src/auth/session.js";
import type { NewSessionRecord } from "../apps/server/src/auth/service.js";

/**
 * Registration domain contract (issue #341): migration shape, normalization
 * helpers, slug collision behavior, password/session handling, and user role
 * validation over an in-memory repository port.
 */

const migrationSql = readFileSync(
  "apps/server/migrations/0017_tenant_registration.sql",
  "utf8",
);

describe("registration migration contract", () => {
  it("defines a SECURITY DEFINER tenant creation function with safe search_path", () => {
    const block = /CREATE OR REPLACE FUNCTION\s+kintsugi_create_tenant\(requested_name text, requested_slug text\)[\s\S]*?\$\$;/i.exec(
      migrationSql,
    )?.[0];
    expect(block).toBeDefined();
    expect(block).toMatch(
      /RETURNS TABLE \(id uuid, name text, slug text, created_at timestamptz\)/i,
    );
    expect(block).toMatch(/LANGUAGE sql/i);
    expect(block).toMatch(/VOLATILE/i);
    expect(block).toMatch(/SECURITY DEFINER/i);
    expect(block).toMatch(/SET search_path = pg_catalog, public/i);
    expect(block).toMatch(/INSERT INTO public\.tenants \(name, slug\)/i);
    expect(block).toMatch(/ON CONFLICT \(slug\) DO NOTHING/i);
    expect(block).toMatch(
      /RETURNING tenants\.id, tenants\.name, tenants\.slug, tenants\.created_at/i,
    );
  });

  it("revokes PUBLIC execute and grants only kintsugi_app without tenants table grants", () => {
    expect(migrationSql).toMatch(
      /REVOKE ALL ON FUNCTION kintsugi_create_tenant\(text, text\) FROM PUBLIC;/i,
    );
    expect(migrationSql).toMatch(
      /GRANT EXECUTE ON FUNCTION kintsugi_create_tenant\(text, text\) TO kintsugi_app;/i,
    );
    expect(migrationSql).not.toMatch(
      /GRANT\s+[^;]*\bON\s+(TABLE\s+)?tenants\b[^;]*TO\s+kintsugi_app/i,
    );
  });

  it("enforces case-insensitive per-tenant email uniqueness in the database", () => {
    expect(migrationSql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_email_uidx\s+ON users \(tenant_id, lower\(email\)\)\s+WHERE email IS NOT NULL;/i,
    );
  });
});

function fixture(parts: string[]): string {
  return parts.join("");
}

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const EMAIL = fixture(["own", "er@ex", "ample.test"]);
const PASSWORD = fixture(["reg", "-domain", "-ok"]);

class FakeRegistrationRepository implements RegistrationRepository {
  readonly tenantCalls: NewTenantOwner[] = [];
  readonly userCalls: NewTenantUser[] = [];
  readonly sessions: NewSessionRecord[] = [];
  readonly takenSlugs = new Set<string>();
  readonly duplicateEmails = new Set<string>();
  private nextUser = 0;

  async createTenantWithOwner(
    input: NewTenantOwner,
  ): Promise<CreateTenantOwnerOutcome> {
    this.tenantCalls.push(input);
    if (this.takenSlugs.has(input.tenantSlug)) {
      return { status: "slug_taken" };
    }
    this.takenSlugs.add(input.tenantSlug);
    this.sessions.push({
      tenantId: TENANT_ID,
      userId: USER_ID,
      tokenHash: input.session.tokenHash,
      expiresAt: input.session.expiresAt,
    });
    return {
      status: "created",
      tenant: {
        id: TENANT_ID,
        name: input.tenantName,
        slug: input.tenantSlug,
      },
      user: {
        id: USER_ID,
        tenantId: TENANT_ID,
        email: input.email,
        name: input.name,
        role: "owner",
      },
    };
  }

  async createUser(
    input: NewTenantUser,
  ): Promise<CreateUserRecordOutcome> {
    this.userCalls.push(input);
    if (this.duplicateEmails.has(input.email)) {
      return { status: "duplicate_email" };
    }
    this.nextUser += 1;
    return {
      status: "created",
      user: {
        id: `user-${this.nextUser}`,
        tenantId: input.tenantId,
        email: input.email,
        name: input.name,
        role: input.role,
      },
    };
  }

}

function makeService() {
  const repository = new FakeRegistrationRepository();
  const hashes: string[] = [];
  const now = new Date("2026-04-01T10:00:00.000Z");
  const service = createRegistrationService({
    repository,
    hashPassword: async (password) => {
      hashes.push(password);
      return `hashed:${password}`;
    },
    now: () => now,
  });
  return { repository, hashes, service, now };
}

describe("registration normalization helpers", () => {
  it("normalizes emails and derives tenant names and slugs", () => {
    expect(normalizeEmail("  Alice@Example.TEST  ")).toBe("alice@example.test");
    expect(normalizeEmail("   ")).toBeNull();
    expect(normalizeEmail(`${"a".repeat(320)}@x`)).toBeNull();
    expect(deriveTenantName("alice@example.test")).toBe("alice workspace");
    expect(slugify("  Acme Corp!!  ")).toBe("acme-corp");
    expect(slugify("---")).toBe("");
    expect(slugify("A".repeat(100))).toHaveLength(64);
  });
});

describe("registration service", () => {
  it("creates a tenant and owner with defaults, hashed password, and session token hash", async () => {
    const { repository, hashes, service, now } = makeService();
    const outcome = await service.register({ email: "  Alice@Example.test ", password: PASSWORD });

    expect(outcome.status).toBe("created");
    if (outcome.status !== "created") return;
    expect(repository.tenantCalls).toEqual([
      {
        tenantName: "alice workspace",
        tenantSlug: "alice-workspace",
        email: "alice@example.test",
        name: "alice@example.test",
        passwordHash: `hashed:${PASSWORD}`,
        session: {
          tokenHash: hashSessionToken(outcome.result.token),
          expiresAt: outcome.result.expiresAt,
        },
      },
    ]);
    expect(hashes).toEqual([PASSWORD]);
    expect(outcome.result.tenant).toEqual({
      id: TENANT_ID,
      name: "alice workspace",
      slug: "alice-workspace",
    });
    expect(outcome.result.user).toEqual({
      id: USER_ID,
      email: "alice@example.test",
      name: "alice@example.test",
      role: "owner",
    });
    expect(outcome.result.ttlSeconds).toBe(SESSION_TTL_SECONDS);
    expect(outcome.result.expiresAt.toISOString()).toBe(
      new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString(),
    );
    expect(repository.sessions).toEqual([
      {
        tenantId: TENANT_ID,
        userId: USER_ID,
        tokenHash: hashSessionToken(outcome.result.token),
        expiresAt: outcome.result.expiresAt,
      },
    ]);
    expect(repository.sessions[0]?.tokenHash).not.toBe(outcome.result.token);
  });

  it("forwards explicit normalized slug/name and trims optional fields", async () => {
    const { repository, service } = makeService();
    const outcome = await service.register({
      email: EMAIL,
      password: PASSWORD,
      name: "  Owner Name ",
      tenantName: "  Acme Corp ",
      tenantSlug: "  Acme-Corp!! ",
    });
    expect(outcome.status).toBe("created");
    expect(repository.tenantCalls[0]).toMatchObject({
      tenantName: "Acme Corp",
      tenantSlug: "acme-corp",
      name: "Owner Name",
    });
  });

  it("reports explicit slug conflicts and retries auto-derived collisions with a suffix", async () => {
    const explicit = makeService();
    explicit.repository.takenSlugs.add("taken");
    const conflict = await explicit.service.register({
      email: EMAIL,
      password: PASSWORD,
      tenantSlug: "taken",
    });
    expect(conflict).toEqual({ status: "slug_taken" });
    expect(explicit.repository.tenantCalls).toHaveLength(1);
    expect(explicit.repository.sessions).toHaveLength(0);

    const auto = makeService();
    auto.repository.takenSlugs.add("alice-workspace");
    const created = await auto.service.register({
      email: "alice@example.test",
      password: PASSWORD,
    });
    expect(created.status).toBe("created");
    expect(auto.repository.tenantCalls).toHaveLength(2);
    expect(auto.repository.tenantCalls[0]?.tenantSlug).toBe("alice-workspace");
    const retried = auto.repository.tenantCalls[1]?.tenantSlug ?? "";
    expect(retried).toMatch(/^alice-workspace-[0-9a-f]{6}$/);
    expect(retried.length).toBeLessThanOrEqual(64);
    expect(auto.repository.sessions).toHaveLength(1);
  });

  it("treats the reserved demo slug as taken for explicit and auto-derived slugs", async () => {
    const explicit = makeService();
    for (const tenantSlug of ["demo", "Demo!", " demo "]) {
      const outcome = await explicit.service.register({
        email: EMAIL,
        password: PASSWORD,
        tenantSlug,
      });
      expect(outcome).toEqual({ status: "slug_taken" });
    }
    expect(explicit.repository.tenantCalls).toHaveLength(0);
    expect(explicit.repository.sessions).toHaveLength(0);

    const auto = makeService();
    const created = await auto.service.register({
      email: EMAIL,
      password: PASSWORD,
      tenantName: "Demo",
    });
    expect(created.status).toBe("created");
    expect(auto.repository.tenantCalls).toHaveLength(1);
    expect(auto.repository.tenantCalls[0]?.tenantSlug).toMatch(
      /^demo-[0-9a-f]{6}$/,
    );
  });

  it("returns invalid_input without hashing or touching the repository on invalid payloads", async () => {
    const { repository, hashes, service } = makeService();
    const invalidInputs = [
      { email: "   ", password: PASSWORD },
      { email: EMAIL, password: "" },
      { email: `${"a".repeat(320)}@x`, password: PASSWORD },
      { email: EMAIL, password: PASSWORD, tenantName: 7 },
      { email: EMAIL, password: PASSWORD, tenantSlug: "!!!" },
      { email: EMAIL, password: PASSWORD, name: { first: "x" } },
    ];
    for (const input of invalidInputs) {
      expect(
        await service.register(input as Parameters<typeof service.register>[0]),
      ).toEqual({ status: "invalid_input" });
    }
    expect(hashes).toHaveLength(0);
    expect(repository.tenantCalls).toHaveLength(0);
  });
});

describe("registration repository mapping", () => {
  function tenantOwnerInput(overrides: Partial<NewTenantOwner> = {}): NewTenantOwner {
    return {
      tenantName: "Registered Workspace",
      tenantSlug: "registered-workspace",
      email: EMAIL,
      name: "Owner",
      passwordHash: "hashed",
      session: {
        tokenHash: "token-hash",
        expiresAt: new Date("2026-04-08T10:00:00.000Z"),
      },
      ...overrides,
    };
  }

  function provisioningPool(options: { failSessionInsert?: boolean } = {}) {
    const queries: string[] = [];
    const paramsLog: unknown[][] = [];
    const pool: RegistrationDbPool = {
      async connect() {
        return {
          async query(text: string, params?: unknown[]) {
            const normalized = text.trim().replace(/\s+/g, " ");
            queries.push(normalized);
            paramsLog.push(params ?? []);
            if (normalized.includes("kintsugi_create_tenant")) {
              return {
                rows: [
                  {
                    id: TENANT_ID,
                    name: "Registered Workspace",
                    slug: "registered-workspace",
                  },
                ],
              };
            }
            if (normalized.startsWith("INSERT INTO users")) {
              return {
                rows: [
                  {
                    id: USER_ID,
                    tenant_id: TENANT_ID,
                    email: EMAIL,
                    name: "Owner",
                    role: "owner",
                  },
                ],
              };
            }
            if (normalized.startsWith("INSERT INTO sessions")) {
              if (options.failSessionInsert === true) {
                throw new Error("session insert failed");
              }
              return { rows: [] };
            }
            if (normalized.startsWith("INSERT INTO audit_events")) {
              return { rows: [{}] };
            }
            if (normalized.startsWith("SELECT now()")) {
              return { rows: [{ now: new Date("2026-04-01T10:00:00.000Z") }] };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
      async query() {
        return { rows: [] };
      },
    };
    return { pool, queries, paramsLog };
  }

  it("inserts the initial session inside the tenant/owner transaction before commit", async () => {
    const { pool, queries, paramsLog } = provisioningPool();
    const repository = createRegistrationRepository(pool);
    const outcome = await repository.createTenantWithOwner(tenantOwnerInput());

    expect(outcome).toEqual({
      status: "created",
      tenant: {
        id: TENANT_ID,
        name: "Registered Workspace",
        slug: "registered-workspace",
      },
      user: {
        id: USER_ID,
        tenantId: TENANT_ID,
        email: EMAIL,
        name: "Owner",
        role: "owner",
      },
    });
    const auditIndex = queries.findIndex((query) =>
      query.startsWith("INSERT INTO audit_events"),
    );
    const indexes = [
      queries.findIndex((query) => query.startsWith("BEGIN")),
      queries.findIndex((query) => query.startsWith("INSERT INTO users")),
      queries.findIndex((query) => query.startsWith("INSERT INTO sessions")),
      auditIndex,
      queries.findIndex((query) => query === "COMMIT"),
    ];
    expect(indexes.every((index) => index >= 0)).toBe(true);
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    expect(paramsLog[auditIndex]).toContain("workspace_registered");
    expect(queries.some((query) => query === "ROLLBACK")).toBe(false);
  });

  it("rolls back the whole registration when the session insert fails", async () => {
    const { pool, queries } = provisioningPool({ failSessionInsert: true });
    const repository = createRegistrationRepository(pool);

    await expect(
      repository.createTenantWithOwner(tenantOwnerInput()),
    ).rejects.toThrow("session insert failed");
    expect(queries.some((query) => query === "ROLLBACK")).toBe(true);
    expect(queries.some((query) => query === "COMMIT")).toBe(false);
  });

  it("maps a database unique violation to duplicate_email without auditing", async () => {
    const queries: string[] = [];
    const pool: RegistrationDbPool = {
      async connect() {
        return {
          async query(text: string) {
            queries.push(text.trim().replace(/\s+/g, " "));
            if (text.includes("INSERT INTO users")) {
              const error = new Error("duplicate key") as Error & {
                code: string;
              };
              error.code = "23505";
              throw error;
            }
            return { rows: [] };
          },
          release() {},
        };
      },
      async query() {
        return { rows: [] };
      },
    };
    const repository = createRegistrationRepository(pool);
    const outcome = await repository.createUser({
      tenantId: TENANT_ID,
      email: EMAIL,
      name: "Owner",
      role: "member",
      passwordHash: "hashed",
    });
    expect(outcome).toEqual({ status: "duplicate_email" });
    expect(queries).toContain("ROLLBACK");
    expect(
      queries.some((query) => query.startsWith("INSERT INTO audit_events")),
    ).toBe(false);
  });

  function userCreationPool(
    options: { existingUser?: boolean; failAuditInsert?: boolean } = {},
  ) {
    const queries: string[] = [];
    const paramsLog: unknown[][] = [];
    const pool: RegistrationDbPool = {
      async connect() {
        return {
          async query(text: string, params?: unknown[]) {
            const normalized = text.trim().replace(/\s+/g, " ");
            queries.push(normalized);
            paramsLog.push(params ?? []);
            if (normalized.startsWith("SELECT id FROM users")) {
              return {
                rows: options.existingUser === true ? [{ id: USER_ID }] : [],
              };
            }
            if (normalized.startsWith("INSERT INTO users")) {
              return {
                rows: [
                  {
                    id: USER_ID,
                    tenant_id: TENANT_ID,
                    email: EMAIL,
                    name: "Member",
                    role: "member",
                  },
                ],
              };
            }
            if (normalized.startsWith("SELECT now()")) {
              return { rows: [{ now: new Date("2026-04-01T10:00:00.000Z") }] };
            }
            if (normalized.startsWith("INSERT INTO audit_events")) {
              if (options.failAuditInsert === true) {
                throw new Error("audit insert failed");
              }
              return { rows: [{}] };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
      async query() {
        return { rows: [] };
      },
    };
    return { pool, queries, paramsLog };
  }

  it("appends one secret-free user_created audit event before commit", async () => {
    const { pool, queries, paramsLog } = userCreationPool();
    const repository = createRegistrationRepository(pool);
    const outcome = await repository.createUser({
      tenantId: TENANT_ID,
      email: EMAIL,
      name: "Member",
      role: "member",
      passwordHash: "secret-hash-value",
      actor: "owner-user-id",
    });

    expect(outcome).toEqual({
      status: "created",
      user: {
        id: USER_ID,
        tenantId: TENANT_ID,
        email: EMAIL,
        name: "Member",
        role: "member",
      },
    });
    const auditIndex = queries.findIndex((query) =>
      query.startsWith("INSERT INTO audit_events"),
    );
    const indexes = [
      queries.findIndex((query) => query.startsWith("BEGIN")),
      queries.findIndex((query) => query.startsWith("INSERT INTO users")),
      auditIndex,
      queries.findIndex((query) => query === "COMMIT"),
    ];
    expect(indexes.every((index) => index >= 0)).toBe(true);
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    expect(queries.some((query) => query === "ROLLBACK")).toBe(false);

    const auditParams = paramsLog[auditIndex] ?? [];
    expect(auditParams[1]).toBe(TENANT_ID);
    expect(auditParams[2]).toBe("owner-user-id");
    expect(auditParams[3]).toBe("user_created");
    expect(auditParams[4]).toBe(USER_ID);
    const payload = JSON.parse(String(auditParams[5])) as Record<
      string,
      unknown
    >;
    expect(payload).toEqual({
      user_id: USER_ID,
      tenant_id: TENANT_ID,
      email: EMAIL,
      name: "Member",
      role: "member",
      action: "create",
      event: "user_created",
      stage: "user",
      actor: "owner-user-id",
    });
    expect(JSON.stringify(auditParams)).not.toContain("secret-hash-value");
    expect(JSON.stringify(payload)).not.toContain("password");
  });

  it("defaults the user_created audit actor to api when none is supplied", async () => {
    const { pool, queries, paramsLog } = userCreationPool();
    const repository = createRegistrationRepository(pool);
    await repository.createUser({
      tenantId: TENANT_ID,
      email: EMAIL,
      name: "Member",
      role: "member",
      passwordHash: "hashed",
    });
    const auditIndex = queries.findIndex((query) =>
      query.startsWith("INSERT INTO audit_events"),
    );
    expect(auditIndex).toBeGreaterThan(-1);
    expect(paramsLog[auditIndex]?.[2]).toBe("api");
  });

  it("writes no audit event when the email already exists", async () => {
    const { pool, queries } = userCreationPool({ existingUser: true });
    const repository = createRegistrationRepository(pool);
    const outcome = await repository.createUser({
      tenantId: TENANT_ID,
      email: EMAIL,
      name: "Member",
      role: "member",
      passwordHash: "hashed",
      actor: "owner-user-id",
    });
    expect(outcome).toEqual({ status: "duplicate_email" });
    expect(
      queries.some((query) => query.startsWith("INSERT INTO audit_events")),
    ).toBe(false);
    expect(
      queries.some((query) => query.startsWith("INSERT INTO users")),
    ).toBe(false);
  });

  it("rolls back the user insert when the audit append fails", async () => {
    const { pool, queries } = userCreationPool({ failAuditInsert: true });
    const repository = createRegistrationRepository(pool);
    await expect(
      repository.createUser({
        tenantId: TENANT_ID,
        email: EMAIL,
        name: "Member",
        role: "member",
        passwordHash: "hashed",
        actor: "owner-user-id",
      }),
    ).rejects.toThrow("audit insert failed");
    expect(queries.some((query) => query === "ROLLBACK")).toBe(true);
    expect(queries.some((query) => query === "COMMIT")).toBe(false);
  });
});

describe("registration user creation", () => {
  it("defaults to member, normalizes email, and hashes the password", async () => {
    const { repository, service } = makeService();
    const outcome = await service.createUser({
      tenantId: TENANT_ID,
      email: "  Member@Example.TEST ",
      password: PASSWORD,
    });
    expect(outcome.status).toBe("created");
    if (outcome.status !== "created") return;
    expect(outcome.user).toMatchObject({
      tenantId: TENANT_ID,
      email: "member@example.test",
      name: "member@example.test",
      role: "member",
    });
    expect(repository.userCalls[0]).toMatchObject({
      tenantId: TENANT_ID,
      email: "member@example.test",
      role: "member",
      passwordHash: `hashed:${PASSWORD}`,
    });
  });

  it("forwards the actor to the repository and defaults it to null", async () => {
    const { repository, service } = makeService();
    await service.createUser({
      tenantId: TENANT_ID,
      email: EMAIL,
      password: PASSWORD,
      actor: "owner-user-id",
    });
    await service.createUser({
      tenantId: TENANT_ID,
      email: `second-${EMAIL}`,
      password: PASSWORD,
    });
    expect(repository.userCalls[0]?.actor).toBe("owner-user-id");
    expect(repository.userCalls[1]?.actor).toBeNull();
  });

  it("allows owner role and rejects invalid roles or duplicate email", async () => {
    const { repository, hashes, service } = makeService();
    const owner = await service.createUser({
      tenantId: TENANT_ID,
      email: "second@example.test",
      password: PASSWORD,
      role: "owner",
      name: "Second Owner",
    });
    expect(owner.status).toBe("created");
    if (owner.status === "created") {
      expect(owner.user.role).toBe("owner");
      expect(owner.user.name).toBe("Second Owner");
    }

    const invalid = await service.createUser({
      tenantId: TENANT_ID,
      email: "third@example.test",
      password: PASSWORD,
      role: "admin",
    });
    expect(invalid).toEqual({ status: "invalid_input" });
    expect(hashes).toHaveLength(1);

    repository.duplicateEmails.add("dupe@example.test");
    const duplicate = await service.createUser({
      tenantId: TENANT_ID,
      email: "Dupe@Example.TEST",
      password: PASSWORD,
    });
    expect(duplicate).toEqual({ status: "duplicate_email" });
  });
});

describe("registration module map contract", () => {
  it("documents the in-transaction workspace_registered audit event in AGENTS.md", () => {
    const row = readFileSync("AGENTS.md", "utf8")
      .split("\n")
      .find((line) => line.startsWith("| `apps/server/src/db/` |"));
    expect(row, "apps/server/src/db module map row").toBeDefined();

    const match = /`registration-repository\.ts` \(([^)]*)\)/.exec(row ?? "");
    expect(match, "registration-repository.ts module map entry").not.toBeNull();
    const description = match?.[1] ?? "";
    for (const phrase of [
      "kintsugi_create_tenant",
      "workspace_registered",
      "audit event",
      "before commit",
      "tenant-scoped user creation",
      "user_created",
    ]) {
      expect(description).toContain(phrase);
    }
  });
});
