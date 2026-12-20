/**
 * Audit event persistence (issue #102): chained append inside a tenant
 * transaction plus tenant-scoped list/verify reads. Append-only: this module
 * never issues UPDATE or DELETE against `audit_events`.
 */
import { randomUUID } from "node:crypto";
import type {
  AppendAuditInput,
  AuditEventRecord,
  AuditRepository,
} from "../audit/types.js";
import {
  AUDIT_GENESIS_HASH,
  computeAuditEventHash,
  deriveAuditStateHashes,
  deriveAuditTarget,
} from "../security/audit-chain.js";
import type { TenantClient, TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const AUDIT_COLUMNS = `id, tenant_id, actor, action, target, payload,
  before_hash, after_hash, prev_hash, hash, created_at`;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const raw = String(value ?? "");
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : raw;
}

function parsePayload(value: unknown): Record<string, unknown> {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return {};
    }
  }
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return {};
}

function parseTime(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value !== "") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function mapAuditEventRow(
  row: Record<string, unknown>,
): AuditEventRecord {
  return {
    id: String(row.id),
    tenant_id: String(row.tenant_id),
    actor: nullableString(row.actor),
    action: String(row.action ?? "unknown"),
    target: nullableString(row.target),
    payload: parsePayload(row.payload),
    before_hash: nullableString(row.before_hash),
    after_hash: nullableString(row.after_hash),
    prev_hash: nullableString(row.prev_hash),
    hash: nullableString(row.hash),
    created_at: toIso(row.created_at),
  };
}

/**
 * Appends one hashed event to the tenant chain. The transaction-scoped
 * advisory lock serializes appends per tenant, reads the latest hashed row,
 * and picks a strictly monotonic `created_at` (>= previous + 1ms).
 */
export async function appendAuditEvent(
  client: TenantClient,
  input: AppendAuditInput,
): Promise<AuditEventRecord> {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext('audit:' || $1::text)::bigint)`,
    [input.tenantId],
  );
  const clock = await client.query("SELECT now() AS now");
  const latest = await client.query(
    `SELECT created_at, hash
       FROM audit_events
      WHERE tenant_id = $1 AND hash IS NOT NULL
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [input.tenantId],
  );
  const lastRow = latest.rows[0];
  const prevHash =
    lastRow === undefined || lastRow.hash === null
      ? AUDIT_GENESIS_HASH
      : String(lastRow.hash);
  const clockMs = parseTime(clock.rows[0]?.now) ?? Date.now();
  const lastMs = lastRow === undefined ? null : parseTime(lastRow.created_at);
  const createdAtMs =
    lastMs !== null && lastMs >= clockMs ? lastMs + 1 : clockMs;
  const createdAt = new Date(createdAtMs).toISOString();

  const payload = input.payload ?? {};
  const derived = deriveAuditStateHashes(payload, input.action);
  const target =
    input.target !== undefined ? input.target : deriveAuditTarget(payload);
  const beforeHash =
    input.beforeHash !== undefined ? input.beforeHash : derived.beforeHash;
  const afterHash =
    input.afterHash !== undefined ? input.afterHash : derived.afterHash;
  const id = randomUUID();
  const hash = computeAuditEventHash({
    id,
    tenant_id: input.tenantId,
    actor: input.actor,
    action: input.action,
    target,
    payload,
    before_hash: beforeHash,
    after_hash: afterHash,
    prev_hash: prevHash,
    created_at: createdAt,
  });

  const inserted = await client.query(
    `INSERT INTO audit_events (
       id, tenant_id, actor, action, target, payload,
       before_hash, after_hash, prev_hash, hash, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11::timestamptz)
     RETURNING ${AUDIT_COLUMNS}`,
    [
      id,
      input.tenantId,
      input.actor,
      input.action,
      target,
      JSON.stringify(payload),
      beforeHash,
      afterHash,
      prevHash,
      hash,
      createdAt,
    ],
  );
  const row = inserted.rows[0];
  if (row === undefined) {
    throw new Error("audit event insert returned no row");
  }
  return mapAuditEventRow(row);
}

export function createAuditRepository(pool: TenantPool): AuditRepository {
  return {
    async list(tenantId: string): Promise<AuditEventRecord[]> {
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT ${AUDIT_COLUMNS}
             FROM audit_events
            WHERE tenant_id = $1
            ORDER BY created_at DESC, id DESC`,
          [tenantId],
        );
        return result.rows.map(mapAuditEventRow);
      });
    },

    async listForVerify(tenantId: string): Promise<AuditEventRecord[]> {
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT ${AUDIT_COLUMNS}
             FROM audit_events
            WHERE tenant_id = $1
            ORDER BY created_at ASC, id ASC`,
          [tenantId],
        );
        return result.rows.map(mapAuditEventRow);
      });
    },
  };
}
