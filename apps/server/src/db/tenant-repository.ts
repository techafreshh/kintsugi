/**
 * Tenant-scoped Postgres repository helpers (issue #85). `createTenant`
 * registers a tenant in the unscoped `tenants` table; every tenant-scoped
 * operation runs through `withTenant` so RLS policies enforce isolation.
 */
import {
  withTenant,
  type TenantPool,
  type TenantQueryResult,
} from "./tenant-context.js";

/** Minimal query interface so repositories compose with `pg.Pool` or fakes. */
export interface QueryablePool {
  query(text: string, params?: unknown[]): Promise<TenantQueryResult>;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface NewTenant {
  name: string;
  slug: string;
}

export interface Failure {
  id: string;
  tenantId: string;
  status: string;
  payload: Record<string, unknown>;
  errorMessage: string | null;
  createdAt: string;
}

export interface NewFailure {
  status?: string;
  payload?: Record<string, unknown>;
  errorMessage?: string | null;
}

export interface TenantRepository {
  readonly tenantId: string;
  createFailure(input?: NewFailure): Promise<Failure>;
  listFailures(): Promise<Failure[]>;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function mapTenant(row: Record<string, unknown>): Tenant {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    createdAt: toIso(row.created_at),
  };
}

function mapFailure(row: Record<string, unknown>): Failure {
  const payload = row.payload;
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    status: String(row.status),
    payload:
      typeof payload === "object" && payload !== null
        ? (payload as Record<string, unknown>)
        : {},
    errorMessage: row.error_message === null || row.error_message === undefined
      ? null
      : String(row.error_message),
    createdAt: toIso(row.created_at),
  };
}

/** Inserts a tenant row and returns its assigned id. */
export async function createTenant(pool: QueryablePool, input: NewTenant): Promise<Tenant> {
  const result = await pool.query(
    "INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id, name, slug, created_at",
    [input.name, input.slug],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error("createTenant returned no row");
  }
  return mapTenant(row);
}

/** Builds a repository whose every tenant-scoped query runs under `tenantId`. */
export function createTenantRepository(pool: TenantPool, tenantId: string): TenantRepository {
  return {
    tenantId,
    async createFailure(input: NewFailure = {}): Promise<Failure> {
      return withTenant(pool, tenantId, async (client) => {
        const payload = input.payload ?? {};
        const result = await client.query(
          `INSERT INTO failures (tenant_id, status, payload, error_message)
           VALUES ($1, $2, $3::jsonb, $4)
           RETURNING id, tenant_id, status, payload, error_message, created_at`,
          [tenantId, input.status ?? "received", JSON.stringify(payload), input.errorMessage ?? null],
        );
        const row = result.rows[0];
        if (row === undefined) {
          throw new Error("createFailure returned no row");
        }
        return mapFailure(row);
      });
    },
    async listFailures(): Promise<Failure[]> {
      return withTenant(pool, tenantId, async (client) => {
        // No application-level tenant predicate on purpose: the RLS policy is
        // the isolation authority, so a missing/broken policy fails the test
        // instead of being masked by a redundant WHERE clause.
        const result = await client.query(
          "SELECT id, tenant_id, status, payload, error_message, created_at FROM failures ORDER BY created_at, id",
        );
        return result.rows.map(mapFailure);
      });
    },
  };
}
