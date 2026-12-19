/**
 * Capture persistence (issue #90): all capture SQL lives here and runs under
 * `tenantScope` so forced RLS isolates tenants. The partial unique index on
 * `(instance_id, execution_id)` is the durable idempotency authority.
 */
import type {
  CaptureClaim,
  CaptureClaimInput,
  CaptureRepository,
} from "../capture/webhook.js";
import type { TenantPool, TenantQueryResult } from "./tenant-context.js";
import { tenantScope, type QueryablePool } from "./tenant.js";

export interface CaptureDbPool extends QueryablePool, TenantPool {
  query(text: string, params?: unknown[]): Promise<TenantQueryResult>;
}

function serializePayload(payload: unknown): string {
  try {
    return JSON.stringify(payload) ?? "{}";
  } catch {
    return "{}";
  }
}

export function createCaptureRepository(
  pool: CaptureDbPool,
): CaptureRepository {
  return {
    async claim(input: CaptureClaimInput): Promise<CaptureClaim> {
      const payload = serializePayload(input.payload);
      return tenantScope(pool, input.tenantId).run(async (client) => {
        // No application-level tenant predicate: RLS is the isolation authority.
        const inserted = await client.query(
          `INSERT INTO failures (
             id, tenant_id, instance_id, status, payload,
             execution_id, artifact_key, error_message
           ) VALUES (
             $1, $2, $3, 'received', $4::jsonb,
             $5, $6, $7
           )
           ON CONFLICT (instance_id, execution_id)
             WHERE instance_id IS NOT NULL AND execution_id IS NOT NULL
           DO NOTHING
           RETURNING id`,
          [
            input.failureId,
            input.tenantId,
            input.instanceId,
            payload,
            input.executionId,
            input.artifactKey,
            input.errorMessage,
          ],
        );
        const created = inserted.rows[0];
        if (created !== undefined) {
          return { created: true, failureId: String(created.id) };
        }
        const existing = await client.query(
          `SELECT id
           FROM failures
           WHERE instance_id = $1 AND execution_id = $2
           LIMIT 1`,
          [input.instanceId, input.executionId],
        );
        const row = existing.rows[0];
        if (row === undefined) {
          throw new Error("capture claim conflict without existing failure");
        }
        return { created: false, failureId: String(row.id) };
      });
    },

    async deleteFailure(tenantId: string, failureId: string): Promise<void> {
      await tenantScope(pool, tenantId).run(async (client) => {
        await client.query("DELETE FROM failures WHERE id = $1", [failureId]);
      });
    },
  };
}
