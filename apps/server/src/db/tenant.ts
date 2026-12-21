/**
 * Tenant metadata and scoped-client seam (issue #86, narrowed in issue #154).
 * `tenants` is the intentionally unscoped registry, so `kintsugi_app` has no
 * direct table privileges: discovery reads go through the granted
 * `SECURITY DEFINER` lookup functions, while `createTenant` remains an
 * admin-only direct write. Every tenant-scoped query goes through
 * `tenantScope(pool, tenantId)` which delegates to `withTenant` for
 * transaction-local RLS context.
 */
import {
  withTenant,
  type TenantClient,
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

export interface TenantScope {
  readonly tenantId: string;
  run<T>(work: (client: TenantClient) => Promise<T>): Promise<T>;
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

/**
 * Lists every tenant through the granted registry lookup function in
 * deterministic order.
 */
export async function listTenants(pool: QueryablePool): Promise<Tenant[]> {
  const result = await pool.query(
    "SELECT id, name, slug, created_at FROM kintsugi_list_tenants()",
  );
  return result.rows.map(mapTenant);
}

/** Looks up a tenant by its unique slug through the granted lookup function. */
export async function findTenantBySlug(
  pool: QueryablePool,
  slug: string,
): Promise<Tenant | null> {
  const result = await pool.query(
    "SELECT id, name, slug, created_at FROM kintsugi_find_tenant_by_slug($1)",
    [slug],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapTenant(row);
}

/** Returns a scoped client handle whose queries run inside `withTenant`. */
export function tenantScope(pool: TenantPool, tenantId: string): TenantScope {
  return {
    tenantId,
    run: <T>(work: (client: TenantClient) => Promise<T>): Promise<T> =>
      withTenant(pool, tenantId, work),
  };
}
