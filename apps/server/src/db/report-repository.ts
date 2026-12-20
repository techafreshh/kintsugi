/**
 * Reports persistence (issue #111): tenant-scoped failure and replay reads
 * for the weekly report. All SQL runs under `tenantScope` (RLS); row shapes
 * are mapped to the domain contracts without performing report math here.
 */
import { mapReplayRow, REPLAY_COLUMNS } from "./replay-mappers.js";
import type {
  ReportFailureRow,
  ReportReplayRow,
  ReportsRepository,
} from "../reports/types.js";
import type { TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const FAILURES_SQL = `SELECT f.id,
       f.workflow_id,
       f.status,
       f.created_at,
       COALESCE(
         f.mttr_ms,
         (SELECT MAX(p.mttr_ms) FROM patches p WHERE p.failure_id = f.id)
       ) AS effective_mttr_ms,
       f.payload
  FROM failures f
 WHERE f.tenant_id = $1
 ORDER BY f.created_at ASC, f.id ASC`;

const REPLAYS_SQL = `SELECT ${REPLAY_COLUMNS}
  FROM replays
 WHERE tenant_id = $1
 ORDER BY created_at ASC, id ASC`;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trimmed(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text === "" ? null : text;
}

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

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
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

function firstNonEmpty(
  record: UnknownRecord,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = trimmed(record[key]);
    if (value !== null) return value;
  }
  return null;
}

/** Extracts a display workflow name from the stored failure payload. */
function workflowNameFromPayload(payload: unknown): string | null {
  const parsed = parseJson(payload);
  if (!isRecord(parsed)) return null;
  const candidates: UnknownRecord[] = [parsed];
  for (const key of ["body", "data"]) {
    const nested = parsed[key];
    if (isRecord(nested)) candidates.push(nested);
  }
  for (const record of candidates) {
    const direct = firstNonEmpty(record, ["workflow_name", "workflowName"]);
    if (direct !== null) return direct;
    const workflow = record.workflow;
    if (isRecord(workflow)) {
      const nested = firstNonEmpty(workflow, [
        "name",
        "workflow_name",
        "workflowName",
      ]);
      if (nested !== null) return nested;
    }
  }
  return null;
}

export function mapReportFailureRow(
  row: Record<string, unknown>,
): ReportFailureRow {
  return {
    id: String(row.id),
    workflowId: nullableString(row.workflow_id),
    workflowName: workflowNameFromPayload(row.payload),
    status: String(row.status ?? ""),
    createdAt: toIso(row.created_at),
    mttrMs: nonNegativeNumber(row.effective_mttr_ms),
  };
}

export function createReportsRepository(pool: TenantPool): ReportsRepository {
  return {
    async loadFailures(tenantId: string): Promise<ReportFailureRow[]> {
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(FAILURES_SQL, [tenantId]);
        return result.rows.map(mapReportFailureRow);
      });
    },

    async loadReplays(tenantId: string): Promise<ReportReplayRow[]> {
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(REPLAYS_SQL, [tenantId]);
        return result.rows.map((row) => {
          const replay = mapReplayRow(row);
          return {
            id: replay.id,
            status: replay.status,
            outcome: replay.outcome,
            createdAt: replay.createdAt,
          };
        });
      });
    },
  };
}
