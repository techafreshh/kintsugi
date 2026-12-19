/**
 * Tenant-scoped Postgres repository helpers (issue #85). `createTenant`
 * registers a tenant in the unscoped `tenants` table; every tenant-scoped
 * operation runs through `tenantScope` so RLS policies enforce isolation.
 */
import type { TenantPool } from "./tenant-context.js";
import {
  createTenant,
  tenantScope,
  type NewTenant,
  type QueryablePool,
  type Tenant,
} from "./tenant.js";

export { createTenant };
export type { NewTenant, QueryablePool, Tenant };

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

/** Builds a repository whose every tenant-scoped query runs under `tenantId`. */
export function createTenantRepository(pool: TenantPool, tenantId: string): TenantRepository {
  const scope = tenantScope(pool, tenantId);
  return {
    tenantId,
    async createFailure(input: NewFailure = {}): Promise<Failure> {
      return scope.run(async (client) => {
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
      return scope.run(async (client) => {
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
