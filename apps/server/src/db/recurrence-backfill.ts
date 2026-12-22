/**
 * Failure fingerprint backfill (issue #432): populates nullable legacy
 * `failures.fingerprint` values inside the migration 0020 transaction using
 * the canonical domain fingerprint so bounded fingerprint-indexed recurrence
 * scans discover pre-existing rows. Runs on the migration admin client.
 */
import { fingerprintForFailure } from "../failures/recurrence.js";
import { mapRecurrenceFailureRow } from "./recurrence-store.js";

const BACKFILL_BATCH_SIZE = 500;

export interface RecurrenceBackfillClient {
  query(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export async function backfillFailureFingerprints(
  client: RecurrenceBackfillClient,
): Promise<number> {
  const tenants = await client.query("SELECT id FROM tenants ORDER BY id");
  let updated = 0;
  for (const tenantRow of tenants.rows) {
    const tenantId = String(tenantRow.id);
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      tenantId,
    ]);
    for (;;) {
      const batch = await client.query(
        `SELECT f.id, f.status, f.workflow_id, f.payload, f.error_message,
                f.timeline, f.created_at,
                d.failure_class AS latest_diagnosis_class
         FROM failures f
         LEFT JOIN LATERAL (
           SELECT failure_class, failure_id
           FROM diagnoses
           WHERE failure_id = f.id
           ORDER BY created_at DESC, id DESC
           LIMIT 1
         ) d ON true
         WHERE f.tenant_id = $1 AND f.fingerprint IS NULL
         ORDER BY f.created_at ASC, f.id ASC
         LIMIT $2`,
        [tenantId, BACKFILL_BATCH_SIZE],
      );
      if (batch.rows.length === 0) break;
      const ids: string[] = [];
      const fingerprints: string[] = [];
      for (const row of batch.rows) {
        ids.push(String(row.id));
        fingerprints.push(fingerprintForFailure(mapRecurrenceFailureRow(row)));
      }
      const result = await client.query(
        `UPDATE failures f
            SET fingerprint = v.fingerprint
           FROM unnest($1::uuid[], $2::text[]) AS v(id, fingerprint)
          WHERE f.id = v.id
            AND f.tenant_id = $3
            AND f.fingerprint IS NULL
          RETURNING f.id`,
        [ids, fingerprints, tenantId],
      );
      updated += result.rows.length;
      if (result.rows.length === 0) break;
      if (batch.rows.length < BACKFILL_BATCH_SIZE) break;
    }
  }
  return updated;
}
