/**
 * Overview persistence (issue #412): tenant-scoped failure, replay, and
 * instance reads for the dashboard aggregate. All SQL runs under
 * `tenantScope` (RLS); row mapping stays free of aggregate math.
 */
import type { OverviewInstance } from "../overview/types.js";
import type {
  OverviewFailureRow,
  OverviewReplayRow,
  OverviewRepository,
} from "../overview/types.js";
import { workflowNameFromPayload } from "./failure-payload.js";
import { mapReplayRow } from "./replay-mappers.js";
import type { TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const FAILURES_SQL = `SELECT f.id,
       f.instance_id,
       f.workflow_id,
       f.status,
       f.error_message,
       f.created_at,
       f.updated_at,
       COALESCE(
         f.mttr_ms,
         (SELECT MAX(p.mttr_ms) FROM patches p WHERE p.failure_id = f.id)
       ) AS effective_mttr_ms,
       f.payload
  FROM failures f
 WHERE f.tenant_id = $1
 ORDER BY f.created_at ASC, f.id ASC`;

const REPLAYS_SQL = `SELECT r.tenant_id,
       r.id,
       r.failure_id,
       r.patch_id,
       r.status,
       r.runner_type,
       r.assertions,
       r.outcome,
       r.mocked_calls,
       r.violations,
       r.logs_object_key,
       r.duration_ms,
       r.started_at,
       r.completed_at,
       r.result,
       r.created_at,
       f.instance_id
  FROM replays r
  LEFT JOIN failures f
    ON f.id = r.failure_id
   AND f.tenant_id = r.tenant_id
 WHERE r.tenant_id = $1
 ORDER BY r.created_at ASC, r.id ASC`;

const INSTANCES_SQL = `SELECT id, name, status, health_status
  FROM instances
 WHERE tenant_id = $1
 ORDER BY created_at ASC, id ASC`;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

function nonNegativeNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

function toIso(value: unknown): string {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime())
      ? value.toISOString()
      : new Date(0).toISOString();
  }
  const text = String(value ?? "");
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : text;
}

export function mapOverviewFailureRow(
  row: Record<string, unknown>,
): OverviewFailureRow {
  return {
    id: String(row.id),
    instanceId: nullableString(row.instance_id),
    workflowId: nullableString(row.workflow_id),
    workflowName: workflowNameFromPayload(row.payload),
    status: String(row.status ?? ""),
    errorMessage: nullableString(row.error_message),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    mttrMs: nonNegativeNumber(row.effective_mttr_ms),
  };
}

export function mapOverviewReplayRow(
  row: Record<string, unknown>,
): OverviewReplayRow {
  const replay = mapReplayRow(row);
  return {
    id: replay.id,
    status: replay.status,
    outcome: replay.outcome,
    createdAt: replay.createdAt,
    instanceId: nullableString(row.instance_id),
  };
}

export function mapOverviewInstanceRow(
  row: Record<string, unknown>,
): OverviewInstance {
  return {
    id: String(row.id),
    label: String(row.name ?? ""),
    status: String(row.status ?? "active"),
    healthStatus: nullableString(row.health_status),
  };
}

export function createOverviewRepository(pool: TenantPool): OverviewRepository {
  return {
    async loadFailures(tenantId: string): Promise<OverviewFailureRow[]> {
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(FAILURES_SQL, [tenantId]);
        return result.rows.map(mapOverviewFailureRow);
      });
    },

    async loadReplays(tenantId: string): Promise<OverviewReplayRow[]> {
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(REPLAYS_SQL, [tenantId]);
        return result.rows.map(mapOverviewReplayRow);
      });
    },

    async loadInstances(tenantId: string): Promise<OverviewInstance[]> {
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(INSTANCES_SQL, [tenantId]);
        return result.rows.map(mapOverviewInstanceRow);
      });
    },
  };
}
