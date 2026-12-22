/**
 * Shared session INSERT writer (issue #362). Both auth login and atomic
 * registration provisioning execute this one canonical statement on a
 * caller-supplied tenant-scoped client so transaction ownership stays with
 * the callers while session schema changes live in one place.
 */
import type { TenantClient } from "./tenant-context.js";

export interface SessionInsert {
  tenantId: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}

export async function insertSession(
  client: TenantClient,
  input: SessionInsert,
): Promise<void> {
  await client.query(
    `INSERT INTO sessions (tenant_id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [input.tenantId, input.userId, input.tokenHash, input.expiresAt],
  );
}
