/**
 * Audit chain backfill (issue #102): runs inside the 0014 migration
 * transaction and chains every tenant's pre-existing audit rows in
 * `(created_at, id)` order without touching actor/action/payload/created_at.
 */
import {
  AUDIT_GENESIS_HASH,
  computeAuditEventHash,
  deriveAuditStateHashes,
  deriveAuditTarget,
  type AuditChainEvent,
} from "../security/audit-chain.js";
import { mapAuditEventRow } from "./audit-repository.js";

export interface BackfillClient {
  query(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export async function backfillAuditChain(
  client: BackfillClient,
): Promise<number> {
  const tenants = await client.query("SELECT id FROM tenants ORDER BY id");
  let updated = 0;
  for (const tenantRow of tenants.rows) {
    const tenantId = String(tenantRow.id);
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      tenantId,
    ]);
    const rows = await client.query(
      `SELECT id, tenant_id, actor, action, target, payload,
              before_hash, after_hash, prev_hash, hash, created_at
         FROM audit_events
        WHERE tenant_id = $1
        ORDER BY created_at ASC, id ASC`,
      [tenantId],
    );
    let prevHash = AUDIT_GENESIS_HASH;
    for (const row of rows.rows) {
      const event: AuditChainEvent = mapAuditEventRow(row);
      const { beforeHash, afterHash } = deriveAuditStateHashes(
        event.payload,
        event.action,
      );
      const target = deriveAuditTarget(event.payload);
      const hashInput = {
        id: event.id,
        tenant_id: event.tenant_id,
        actor: event.actor,
        action: event.action,
        target,
        payload: event.payload,
        before_hash: beforeHash,
        after_hash: afterHash,
        prev_hash: prevHash,
        created_at: event.created_at,
      };
      const hash = computeAuditEventHash(hashInput);
      await client.query(
        `UPDATE audit_events
            SET target = $2,
                before_hash = $3,
                after_hash = $4,
                prev_hash = $5,
                hash = $6
          WHERE id = $1 AND tenant_id = $7`,
        [
          event.id,
          target,
          beforeHash,
          afterHash,
          prevHash,
          hash,
          event.tenant_id,
        ],
      );
      prevHash = hash;
      updated += 1;
    }
  }
  return updated;
}
