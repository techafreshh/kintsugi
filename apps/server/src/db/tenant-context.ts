/**
 * Transaction-scoped tenant context for Postgres RLS (issue #85). Every
 * tenant-scoped read/write runs inside `withTenant`, which switches the
 * transaction to the least-privilege application role, sets the transaction-
 * local `app.tenant_id` GUC, and always rolls back on failure. Structural
 * interfaces keep this module testable without a live Postgres.
 */

/** Least-privilege role that cannot bypass Row Level Security. */
export const APP_ROLE = "kintsugi_app";

/** Transaction-local GUC read by every RLS policy. */
export const TENANT_SETTING = "app.tenant_id";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TenantQueryResult {
  rows: Array<Record<string, unknown>>;
}

export interface TenantClient {
  query(text: string, params?: unknown[]): Promise<TenantQueryResult>;
}

export interface TenantConnection extends TenantClient {
  release(): void;
}

export interface TenantPool {
  connect(): Promise<TenantConnection>;
}

/** Returns true for canonical hyphenated UUIDs; tenant scopes reject anything else. */
export function isTenantId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/**
 * Runs `work` on one connection inside a transaction whose RLS context is
 * `tenantId`. `SET LOCAL` and `set_config(..., true)` keep the role and tenant
 * scoped to the transaction, so pooled connections never leak tenant context
 * to the next borrower. Invalid tenant ids are rejected before connecting.
 */
export async function withTenant<T>(
  pool: TenantPool,
  tenantId: string,
  work: (client: TenantClient) => Promise<T>,
): Promise<T> {
  if (!isTenantId(tenantId)) {
    throw new Error(`invalid tenant id: ${tenantId}`);
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    try {
      await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
      await client.query(`SELECT set_config('${TENANT_SETTING}', $1, true)`, [tenantId]);
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The original failure is the one worth surfacing.
      }
      throw error;
    }
  } finally {
    client.release();
  }
}
