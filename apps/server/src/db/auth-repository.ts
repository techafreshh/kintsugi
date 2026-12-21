/**
 * Auth persistence (issue #86). All user/session SQL lives here and runs
 * through `tenantScope` so forced RLS isolates each tenant; only the
 * unscoped `tenants` registry is read through the granted lookup functions for
 * tenant discovery.
 */
import type {
  AuthRepository,
  AuthTenant,
  AuthUser,
  NewSessionRecord,
  StoredSession,
} from "../auth/service.js";
import type { TenantPool, TenantQueryResult } from "./tenant-context.js";
import {
  findTenantBySlug,
  listTenants,
  tenantScope,
  type QueryablePool,
} from "./tenant.js";

export interface AuthDbPool extends QueryablePool, TenantPool {
  query(text: string, params?: unknown[]): Promise<TenantQueryResult>;
}

function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  return new Date(String(value));
}

function mapUser(row: Record<string, unknown>): AuthUser {
  const passwordHash = row.password_hash;
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    email: String(row.email ?? ""),
    role: String(row.role),
    passwordHash:
      passwordHash === null || passwordHash === undefined
        ? null
        : String(passwordHash),
  };
}

function mapSession(row: Record<string, unknown>): StoredSession {
  return {
    tenantId: String(row.tenant_id),
    userId: String(row.user_id),
    role: String(row.role),
    expiresAt: toDate(row.expires_at),
  };
}

export function createAuthRepository(pool: AuthDbPool): AuthRepository {
  return {
    async listTenants(): Promise<AuthTenant[]> {
      const tenants = await listTenants(pool);
      return tenants.map((tenant) => ({ id: tenant.id, slug: tenant.slug }));
    },

    async findTenantBySlug(slug: string): Promise<AuthTenant | null> {
      const tenant = await findTenantBySlug(pool, slug);
      return tenant === null ? null : { id: tenant.id, slug: tenant.slug };
    },

    async findUserByEmail(tenantId: string, email: string): Promise<AuthUser | null> {
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT id, tenant_id, email, role, password_hash
           FROM users
           WHERE lower(email) = $1
           ORDER BY created_at, id
           LIMIT 1`,
          [email.trim().toLowerCase()],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapUser(row);
      });
    },

    async createSession(input: NewSessionRecord): Promise<void> {
      await tenantScope(pool, input.tenantId).run(async (client) => {
        await client.query(
          `INSERT INTO sessions (tenant_id, user_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4)`,
          [input.tenantId, input.userId, input.tokenHash, input.expiresAt],
        );
      });
    },

    async findSessionByTokenHash(tokenHash: string): Promise<StoredSession | null> {
      const tenants = await listTenants(pool);
      for (const tenant of tenants) {
        const session = await tenantScope(pool, tenant.id).run(async (client) => {
          const result = await client.query(
            `SELECT s.tenant_id, s.user_id, s.expires_at, u.role
             FROM sessions s
             JOIN users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
             WHERE s.token_hash = $1
               AND s.expires_at IS NOT NULL
               AND s.expires_at > now()
             LIMIT 1`,
            [tokenHash],
          );
          const row = result.rows[0];
          return row === undefined ? null : mapSession(row);
        });
        if (session !== null) return session;
      }
      return null;
    },

    async deleteSession(tenantId: string, tokenHash: string): Promise<void> {
      await tenantScope(pool, tenantId).run(async (client) => {
        await client.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
      });
    },
  };
}
