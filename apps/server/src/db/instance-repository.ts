/**
 * Instance persistence (issue #89). All SQL lives here and runs through
 * `tenantScope` so forced RLS isolates each tenant; hook-token lookup scans
 * the unscoped tenant registry and probes each tenant scope like sessions.
 */
import { normalizeInstanceScopes } from "@kintsugi/shared";
import type {
  InstanceRecord,
  InstanceRepository,
  RotateKeyRecord,
} from "../instances/service.js";
import type { DeploymentType } from "../instances/health.js";
import { isInstanceId } from "../instances/service.js";
import { appendAuditEvent } from "./audit-repository.js";
import type { TenantPool, TenantQueryResult } from "./tenant-context.js";
import {
  listTenants,
  tenantScope,
  type QueryablePool,
} from "./tenant.js";

export interface InstanceDbPool extends QueryablePool, TenantPool {
  query(text: string, params?: unknown[]): Promise<TenantQueryResult>;
}

const INSTANCE_COLUMNS = `id, tenant_id, name, base_url, status,
  api_key_encrypted, encryption_key_id, webhook_token_hash,
  webhook_secret_hash, deployment_type, scopes, health_status,
  last_checked_at, disconnected_at, created_at, updated_at`;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function toNullableDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const date = toDate(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function parseScopes(value: unknown): string[] {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is string => typeof item === "string" && item !== "",
  );
}

function parseDeploymentType(value: unknown): DeploymentType | null {
  return value === "cloud" || value === "self_hosted" ? value : null;
}

function normalizeActor(actor: string | null | undefined): string {
  const trimmed = typeof actor === "string" ? actor.trim() : "";
  return trimmed === "" ? "api" : trimmed;
}

function mapInstance(row: Record<string, unknown>): InstanceRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    label: String(row.name ?? ""),
    baseUrl: String(row.base_url ?? ""),
    status: String(row.status ?? "active"),
    apiKeyEncrypted: nullableString(row.api_key_encrypted),
    encryptionKeyId: nullableString(row.encryption_key_id),
    webhookTokenHash: nullableString(row.webhook_token_hash),
    webhookSecretHash: nullableString(row.webhook_secret_hash),
    deploymentType: parseDeploymentType(row.deployment_type),
    scopes: normalizeInstanceScopes(parseScopes(row.scopes)),
    healthStatus: nullableString(row.health_status),
    lastCheckedAt: toNullableDate(row.last_checked_at),
    disconnectedAt: toNullableDate(row.disconnected_at),
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

export function createInstanceRepository(
  pool: InstanceDbPool,
): InstanceRepository {
  return {
    async listByTenant(tenantId: string): Promise<InstanceRecord[]> {
      return tenantScope(pool, tenantId).run(async (client) => {
        // No application-level tenant predicate: RLS is the isolation authority.
        const result = await client.query(
          `SELECT ${INSTANCE_COLUMNS}
           FROM instances
           ORDER BY created_at, id`,
        );
        return result.rows.map(mapInstance);
      });
    },

    async findById(
      tenantId: string,
      id: string,
    ): Promise<InstanceRecord | null> {
      if (!isInstanceId(id)) return null;
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT ${INSTANCE_COLUMNS}
           FROM instances
           WHERE id = $1
           LIMIT 1`,
          [id],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapInstance(row);
      });
    },

    async create(
      input: InstanceRecord,
      actor?: string | null,
    ): Promise<InstanceRecord> {
      const auditActor = normalizeActor(actor);
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const result = await client.query(
          `INSERT INTO instances (
             id, tenant_id, name, base_url, status, api_key_encrypted,
             encryption_key_id, webhook_token_hash, webhook_secret_hash,
             deployment_type, scopes, health_status, last_checked_at,
             disconnected_at, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9,
             $10, $11::jsonb, $12, $13,
             $14, $15, $16
           )
           RETURNING ${INSTANCE_COLUMNS}`,
          [
            input.id,
            input.tenantId,
            input.label,
            input.baseUrl,
            input.status,
            input.apiKeyEncrypted,
            input.encryptionKeyId,
            input.webhookTokenHash,
            input.webhookSecretHash,
            input.deploymentType,
            JSON.stringify(input.scopes),
            input.healthStatus,
            input.lastCheckedAt,
            input.disconnectedAt,
            input.createdAt,
            input.updatedAt,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) {
          throw new Error("createInstance returned no row");
        }
        const record = mapInstance(row);
        await appendAuditEvent(client, {
          tenantId: record.tenantId,
          actor: auditActor,
          action: "instance_created",
          target: record.id,
          payload: {
            instance_id: record.id,
            tenant_id: record.tenantId,
            label: record.label,
            base_url: record.baseUrl,
            status: record.status,
            deployment_type: record.deploymentType,
            health_status: record.healthStatus,
            scopes: record.scopes,
            action: "create",
            event: "instance_created",
            stage: "instance",
            actor: auditActor,
          },
        });
        return record;
      });
    },

    async updateRotatedKey(
      input: RotateKeyRecord,
      actor?: string | null,
    ): Promise<InstanceRecord | null> {
      if (!isInstanceId(input.id)) return null;
      const auditActor = normalizeActor(actor);
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const result = await client.query(
          `UPDATE instances
           SET api_key_encrypted = $2,
               encryption_key_id = $3,
               webhook_secret_hash = $4,
               updated_at = $5
           WHERE id = $1 AND status = 'active'
           RETURNING ${INSTANCE_COLUMNS}`,
          [
            input.id,
            input.apiKeyEncrypted,
            input.encryptionKeyId,
            input.webhookSecretHash,
            input.updatedAt,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) return null;
        const record = mapInstance(row);
        await appendAuditEvent(client, {
          tenantId: record.tenantId,
          actor: auditActor,
          action: "instance_key_rotated",
          target: record.id,
          payload: {
            instance_id: record.id,
            tenant_id: record.tenantId,
            label: record.label,
            base_url: record.baseUrl,
            status: record.status,
            rotated: true,
            webhook_secret_rotated: true,
            action: "rotate_key",
            event: "instance_key_rotated",
            stage: "instance",
            actor: auditActor,
          },
        });
        return record;
      });
    },

    async disconnect(
      tenantId: string,
      id: string,
      at: Date,
      actor?: string | null,
    ): Promise<InstanceRecord | null> {
      if (!isInstanceId(id)) return null;
      const auditActor = normalizeActor(actor);
      return tenantScope(pool, tenantId).run(async (client) => {
        const locked = await client.query(
          `SELECT status
           FROM instances
           WHERE id = $1
           FOR UPDATE`,
          [id],
        );
        const existing = locked.rows[0];
        if (existing === undefined) return null;
        const from = String(existing.status ?? "");
        const result = await client.query(
          `UPDATE instances
           SET status = 'disconnected',
               webhook_token_hash = NULL,
               webhook_secret_hash = NULL,
               disconnected_at = $2,
               updated_at = $2
           WHERE id = $1
           RETURNING ${INSTANCE_COLUMNS}`,
          [id, at],
        );
        const row = result.rows[0];
        if (row === undefined) return null;
        const record = mapInstance(row);
        await appendAuditEvent(client, {
          tenantId: record.tenantId,
          actor: auditActor,
          action: "instance_disconnected",
          target: record.id,
          payload: {
            instance_id: record.id,
            tenant_id: record.tenantId,
            label: record.label,
            base_url: record.baseUrl,
            from,
            to: "disconnected",
            status: record.status,
            action: "disconnect",
            event: "instance_disconnected",
            stage: "instance",
            actor: auditActor,
          },
        });
        return record;
      });
    },

    async findActiveByWebhookTokenHash(
      tokenHash: string,
    ): Promise<InstanceRecord | null> {
      if (tokenHash === "") return null;
      const tenants = await listTenants(pool);
      for (const tenant of tenants) {
        const found = await tenantScope(pool, tenant.id).run(async (client) => {
          const result = await client.query(
            `SELECT ${INSTANCE_COLUMNS}
             FROM instances
             WHERE webhook_token_hash = $1 AND status = 'active'
             LIMIT 1`,
            [tokenHash],
          );
          const row = result.rows[0];
          return row === undefined ? null : mapInstance(row);
        });
        if (found !== null) return found;
      }
      return null;
    },
  };
}
