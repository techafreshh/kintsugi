/**
 * Auth use cases (issue #86): login credential verification, opaque session
 * issuance/verification, and logout revocation. Framework- and pg-free: all
 * persistence goes through the injected `AuthRepository`. Login miss paths
 * verify against a dummy scrypt hash so latency does not reveal account or
 * tenant existence (issue #160).
 */
import {
  DUMMY_PASSWORD_HASH,
  parseScryptHash,
  verifyPassword,
} from "./password.js";
import { isRole, type Role } from "./roles.js";
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_TTL_SECONDS,
} from "./session.js";

export interface AuthTenant {
  id: string;
  slug: string;
}

export interface AuthUser {
  id: string;
  tenantId: string;
  email: string;
  role: string;
  passwordHash: string | null;
}

export interface StoredSession {
  tenantId: string;
  userId: string;
  role: string;
  expiresAt: Date;
}

export interface NewSessionRecord {
  tenantId: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface AuthRepository {
  listTenants(): Promise<AuthTenant[]>;
  findTenantBySlug(slug: string): Promise<AuthTenant | null>;
  findUserByEmail(tenantId: string, email: string): Promise<AuthUser | null>;
  createSession(input: NewSessionRecord): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<StoredSession | null>;
  deleteSession(tenantId: string, tokenHash: string): Promise<void>;
}

export interface AuthContext {
  tenantId: string;
  userId: string;
  role: Role;
  /** True only for the anonymous read-only demo preview identity. */
  preview?: boolean;
}

export interface LoginInput {
  email: string;
  password: string;
  tenantSlug?: string | null;
}

export interface LoginResult {
  token: string;
  expiresAt: Date;
  ttlSeconds: number;
  auth: AuthContext;
}

export interface AuthService {
  login(input: LoginInput): Promise<LoginResult | null>;
  verifySession(token: string): Promise<AuthContext | null>;
  logout(token: string, tenantId: string): Promise<void>;
}

export interface AuthServiceOptions {
  repository: AuthRepository;
  now?: () => Date;
  ttlSeconds?: number;
  verifyPassword?: (password: string, stored: string) => Promise<boolean>;
}

function resolveTtl(ttlSeconds: number | undefined): number {
  if (
    ttlSeconds !== undefined &&
    Number.isFinite(ttlSeconds) &&
    ttlSeconds > 0
  ) {
    return Math.floor(ttlSeconds);
  }
  return SESSION_TTL_SECONDS;
}

export function createAuthService(options: AuthServiceOptions): AuthService {
  const { repository } = options;
  const now = options.now ?? (() => new Date());
  const ttlSeconds = resolveTtl(options.ttlSeconds);
  const checkPassword = options.verifyPassword ?? verifyPassword;

  async function attemptLogin(
    tenant: AuthTenant,
    email: string,
    password: string,
  ): Promise<LoginResult | null> {
    const user = await repository.findUserByEmail(tenant.id, email);
    if (
      user === null ||
      user.passwordHash === null ||
      !isRole(user.role) ||
      parseScryptHash(user.passwordHash) === null
    ) {
      await checkPassword(password, DUMMY_PASSWORD_HASH);
      return null;
    }
    if (!(await checkPassword(password, user.passwordHash))) return null;

    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const expiresAt = new Date(now().getTime() + ttlSeconds * 1000);
    await repository.createSession({
      tenantId: tenant.id,
      userId: user.id,
      tokenHash,
      expiresAt,
    });
    return {
      token,
      expiresAt,
      ttlSeconds,
      auth: {
        tenantId: tenant.id,
        userId: user.id,
        role: user.role,
      },
    };
  }

  return {
    async login(input: LoginInput): Promise<LoginResult | null> {
      const email = input.email.trim().toLowerCase();
      if (email === "" || input.password === "") return null;
      const slug = input.tenantSlug?.trim() ?? "";
      if (slug !== "") {
        const tenant = await repository.findTenantBySlug(slug);
        if (tenant === null) {
          await checkPassword(input.password, DUMMY_PASSWORD_HASH);
          return null;
        }
        return attemptLogin(tenant, email, input.password);
      }
      const tenants = await repository.listTenants();
      if (tenants.length === 0) {
        await checkPassword(input.password, DUMMY_PASSWORD_HASH);
        return null;
      }
      for (const tenant of tenants) {
        const result = await attemptLogin(tenant, email, input.password);
        if (result !== null) return result;
      }
      return null;
    },

    async verifySession(token: string): Promise<AuthContext | null> {
      if (typeof token !== "string" || token === "") return null;
      const tokenHash = hashSessionToken(token);
      const session = await repository.findSessionByTokenHash(tokenHash);
      if (session === null) return null;
      const expiresAt =
        session.expiresAt instanceof Date
          ? session.expiresAt
          : new Date(session.expiresAt);
      if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now().getTime()) {
        return null;
      }
      if (!isRole(session.role)) return null;
      return {
        tenantId: session.tenantId,
        userId: session.userId,
        role: session.role,
      };
    },

    async logout(token: string, tenantId: string): Promise<void> {
      if (typeof token !== "string" || token === "" || tenantId === "") return;
      await repository.deleteSession(tenantId, hashSessionToken(token));
    },
  };
}
