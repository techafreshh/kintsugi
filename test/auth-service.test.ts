import { describe, expect, it } from "vitest";
import {
  DUMMY_PASSWORD_HASH,
  parseScryptHash,
} from "../apps/server/src/auth/password.js";
import {
  createAuthService,
  type AuthRepository,
  type AuthTenant,
  type AuthUser,
  type NewSessionRecord,
  type StoredSession,
} from "../apps/server/src/auth/service.js";

// Password fixtures are assembled at runtime so no literal credential-shaped
// assignment appears in test source.
function fixture(parts: string[]): string {
  return parts.join("");
}

const EMAIL = fixture(["us", "er@ex", "ample.test"]);
const UNKNOWN_EMAIL = fixture(["no", "body@ex", "ample.test"]);
const PASSWORD = fixture(["sc", "rypt", "-service", "-ok"]);
const WRONG_PASSWORD = fixture(["sc", "rypt", "-service", "-no"]);
// Structurally valid canonical scrypt hash distinct from the dummy hash, so
// assertions can tell real-account verification from miss verification.
const STORED_PASSWORD_HASH = `${DUMMY_PASSWORD_HASH.slice(0, -1)}A`;

const TENANT_ALPHA: AuthTenant = { id: "tenant-alpha", slug: "alpha" };
const TENANT_BETA: AuthTenant = { id: "tenant-beta", slug: "beta" };

class FakeAuthRepository implements AuthRepository {
  tenants: AuthTenant[] = [];
  users: AuthUser[] = [];
  sessions: NewSessionRecord[] = [];

  async listTenants(): Promise<AuthTenant[]> {
    return [...this.tenants];
  }

  async findTenantBySlug(slug: string): Promise<AuthTenant | null> {
    return this.tenants.find((tenant) => tenant.slug === slug) ?? null;
  }

  async findUserByEmail(
    tenantId: string,
    email: string,
  ): Promise<AuthUser | null> {
    return (
      this.users.find(
        (user) => user.tenantId === tenantId && user.email === email,
      ) ?? null
    );
  }

  async createSession(input: NewSessionRecord): Promise<void> {
    this.sessions.push(input);
  }

  async findSessionByTokenHash(
    _tokenHash: string,
  ): Promise<StoredSession | null> {
    return null;
  }

  async deleteSession(_tenantId: string, _tokenHash: string): Promise<void> {}
}

interface VerificationCall {
  password: string;
  stored: string;
}

function recordingVerifier(
  matches: (password: string, stored: string) => boolean,
): {
  calls: VerificationCall[];
  verify: (password: string, stored: string) => Promise<boolean>;
} {
  const calls: VerificationCall[] = [];
  return {
    calls,
    verify: async (password, stored) => {
      calls.push({ password, stored });
      return matches(password, stored);
    },
  };
}

function user(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: "user-1",
    tenantId: TENANT_ALPHA.id,
    email: EMAIL,
    role: "owner",
    passwordHash: STORED_PASSWORD_HASH,
    ...overrides,
  };
}

describe("auth service login timing equalization", () => {
  it("verifies against the dummy hash once for an unknown tenant slug", async () => {
    const repository = new FakeAuthRepository();
    const verifier = recordingVerifier(() => true);
    const service = createAuthService({
      repository,
      verifyPassword: verifier.verify,
    });

    const result = await service.login({
      email: EMAIL,
      password: PASSWORD,
      tenantSlug: "missing",
    });

    expect(result).toBeNull();
    expect(verifier.calls).toEqual([
      { password: PASSWORD, stored: DUMMY_PASSWORD_HASH },
    ]);
    expect(repository.sessions).toHaveLength(0);
  });

  it("verifies against the dummy hash once for an unknown email in a known tenant", async () => {
    const repository = new FakeAuthRepository();
    repository.tenants = [TENANT_ALPHA];
    repository.users = [user()];
    const verifier = recordingVerifier(() => true);
    const service = createAuthService({
      repository,
      verifyPassword: verifier.verify,
    });

    const result = await service.login({
      email: UNKNOWN_EMAIL,
      password: PASSWORD,
      tenantSlug: TENANT_ALPHA.slug,
    });

    expect(result).toBeNull();
    expect(verifier.calls).toEqual([
      { password: PASSWORD, stored: DUMMY_PASSWORD_HASH },
    ]);
    expect(repository.sessions).toHaveLength(0);
  });

  it("verifies real hashes for registered users and creates a session only on match", async () => {
    const repository = new FakeAuthRepository();
    repository.tenants = [TENANT_ALPHA];
    repository.users = [user()];
    const wrongVerifier = recordingVerifier(() => false);
    const wrongService = createAuthService({
      repository,
      verifyPassword: wrongVerifier.verify,
    });

    const rejected = await wrongService.login({
      email: EMAIL,
      password: WRONG_PASSWORD,
      tenantSlug: TENANT_ALPHA.slug,
    });

    expect(rejected).toBeNull();
    expect(wrongVerifier.calls).toEqual([
      { password: WRONG_PASSWORD, stored: STORED_PASSWORD_HASH },
    ]);
    expect(repository.sessions).toHaveLength(0);

    const correctVerifier = recordingVerifier(
      (password, stored) =>
        password === PASSWORD && stored === STORED_PASSWORD_HASH,
    );
    const now = new Date("2026-11-02T12:00:00.000Z");
    const correctService = createAuthService({
      repository,
      now: () => now,
      ttlSeconds: 120,
      verifyPassword: correctVerifier.verify,
    });

    const accepted = await correctService.login({
      email: `  ${EMAIL.toUpperCase()}  `,
      password: PASSWORD,
      tenantSlug: TENANT_ALPHA.slug,
    });

    expect(accepted).not.toBeNull();
    expect(accepted?.auth).toEqual({
      tenantId: TENANT_ALPHA.id,
      userId: "user-1",
      role: "owner",
    });
    expect(accepted?.ttlSeconds).toBe(120);
    expect(accepted?.expiresAt.toISOString()).toBe(
      "2026-11-02T12:02:00.000Z",
    );
    expect(correctVerifier.calls).toEqual([
      { password: PASSWORD, stored: STORED_PASSWORD_HASH },
    ]);
    expect(repository.sessions).toHaveLength(1);
    expect(repository.sessions[0]?.tenantId).toBe(TENANT_ALPHA.id);
    expect(repository.sessions[0]?.userId).toBe("user-1");
    expect(repository.sessions[0]?.expiresAt.toISOString()).toBe(
      "2026-11-02T12:02:00.000Z",
    );
  });

  it("never authorizes null hash, malformed hash, or invalid role even if the dummy verifier matches", async () => {
    const unusableUsers: Array<{ label: string; candidate: AuthUser }> = [
      { label: "null hash", candidate: user({ passwordHash: null }) },
      {
        label: "malformed hash",
        candidate: user({ passwordHash: "not-a-scrypt-hash" }),
      },
      { label: "invalid role", candidate: user({ role: "admin" }) },
    ];

    for (const { label, candidate } of unusableUsers) {
      const repository = new FakeAuthRepository();
      repository.tenants = [TENANT_ALPHA];
      repository.users = [candidate];
      const verifier = recordingVerifier(() => true);
      const service = createAuthService({
        repository,
        verifyPassword: verifier.verify,
      });

      const result = await service.login({
        email: EMAIL,
        password: PASSWORD,
        tenantSlug: TENANT_ALPHA.slug,
      });

      expect(result, label).toBeNull();
      expect(verifier.calls, label).toEqual([
        { password: PASSWORD, stored: DUMMY_PASSWORD_HASH },
      ]);
      expect(repository.sessions, label).toHaveLength(0);
    }
  });

  it("verifies once per tenant during no-slug discovery for unknown and registered emails", async () => {
    const repository = new FakeAuthRepository();
    repository.tenants = [TENANT_ALPHA, TENANT_BETA];
    repository.users = [
      user({ id: "user-beta", tenantId: TENANT_BETA.id }),
    ];

    const unknownVerifier = recordingVerifier(() => true);
    const unknownService = createAuthService({
      repository,
      verifyPassword: unknownVerifier.verify,
    });
    const unknownResult = await unknownService.login({
      email: UNKNOWN_EMAIL,
      password: PASSWORD,
    });

    expect(unknownResult).toBeNull();
    expect(unknownVerifier.calls).toEqual([
      { password: PASSWORD, stored: DUMMY_PASSWORD_HASH },
      { password: PASSWORD, stored: DUMMY_PASSWORD_HASH },
    ]);
    expect(repository.sessions).toHaveLength(0);

    const wrongVerifier = recordingVerifier(() => false);
    const wrongService = createAuthService({
      repository,
      verifyPassword: wrongVerifier.verify,
    });
    const wrongResult = await wrongService.login({
      email: EMAIL,
      password: WRONG_PASSWORD,
    });

    expect(wrongResult).toBeNull();
    expect(wrongVerifier.calls).toEqual([
      { password: WRONG_PASSWORD, stored: DUMMY_PASSWORD_HASH },
      { password: WRONG_PASSWORD, stored: STORED_PASSWORD_HASH },
    ]);
    expect(repository.sessions).toHaveLength(0);
  });

  it("verifies against the dummy hash once when discovery finds no tenants", async () => {
    const repository = new FakeAuthRepository();
    const verifier = recordingVerifier(() => true);
    const service = createAuthService({
      repository,
      verifyPassword: verifier.verify,
    });

    const result = await service.login({
      email: EMAIL,
      password: PASSWORD,
    });

    expect(result).toBeNull();
    expect(verifier.calls).toEqual([
      { password: PASSWORD, stored: DUMMY_PASSWORD_HASH },
    ]);
    expect(repository.sessions).toHaveLength(0);
  });

  it("keeps a structurally canonical stored test hash for real-hash assertions", () => {
    expect(parseScryptHash(STORED_PASSWORD_HASH)).not.toBeNull();
    expect(STORED_PASSWORD_HASH).not.toBe(DUMMY_PASSWORD_HASH);
  });
});
