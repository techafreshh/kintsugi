/**
 * Failure API persistence (issue #93): tenant-scoped list filters, detail
 * bundle reads (latest diagnosis, patches, replays, audit events), and locked
 * status transitions that append one `audit_events` `status_transition` row.
 * All SQL runs under `tenantScope`; RLS is the isolation authority.
 */
import {
  isFailureId,
  normalizeStatus,
  type FailureDetailData,
  type FailureListFilters,
  type FailureListRow,
  type FailureRepository,
  type StatusTransitionInput,
  type StatusTransitionResult,
} from "../../failures/index.js";
import { appendAuditEvent } from "../audit-repository.js";
import { DIAGNOSIS_COLUMNS, mapDiagnosis } from "../diagnosis-mappers.js";
import {
  AUDIT_COLUMNS,
  FAILURE_COLUMNS,
  FAILURE_INSTANCE_LABEL_COLUMN,
  mapAuditEvent,
  mapFailure,
  mapPatch,
  nullableString,
  PATCH_COLUMNS,
} from "../failure-mappers.js";
import { listLlmTracesForFailure } from "../llm-trace-repository.js";
import {
  emitRecurrenceAudits,
  prepareRecurrenceRefresh,
} from "../recurrence-repository.js";
import { mapReplayRow, REPLAY_COLUMNS } from "../replay-mappers.js";
import type { TenantClient, TenantPool } from "../tenant-context.js";
import { tenantScope } from "../tenant.js";

const PRIOR_STATE_COLUMNS = `
  (SELECT pf.status
   FROM failures pf
   WHERE pf.id = f.prior_failure_id AND pf.tenant_id = f.tenant_id) AS prior_failure_status,
  (SELECT pp.status
   FROM patches pp
   WHERE pp.id = CASE
     WHEN f.rollback_proposal->>'patch_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     THEN (f.rollback_proposal->>'patch_id')::uuid
   END
     AND pp.tenant_id = f.tenant_id) AS prior_patch_status`;

async function loadDetail(
  client: TenantClient,
  failureId: string,
): Promise<FailureDetailData | null> {
  const failureResult = await client.query(
    `SELECT ${FAILURE_COLUMNS}, ${PRIOR_STATE_COLUMNS},
            ${FAILURE_INSTANCE_LABEL_COLUMN}
     FROM failures f
     WHERE f.id = $1
     LIMIT 1`,
    [failureId],
  );
  const failureRow = failureResult.rows[0];
  if (failureRow === undefined) return null;

  const diagnosisResult = await client.query(
    `SELECT ${DIAGNOSIS_COLUMNS}
     FROM diagnoses
     WHERE failure_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [failureId],
  );
  const patchesResult = await client.query(
    `SELECT ${PATCH_COLUMNS}
     FROM patches
     WHERE failure_id = $1
     ORDER BY created_at ASC, id ASC`,
    [failureId],
  );
  const replaysResult = await client.query(
    `SELECT ${REPLAY_COLUMNS}
     FROM replays
     WHERE failure_id = $1
     ORDER BY created_at ASC, id ASC`,
    [failureId],
  );
  const auditResult = await client.query(
    `SELECT ${AUDIT_COLUMNS}
     FROM audit_events
     WHERE payload->>'failure_id' = $1
     ORDER BY created_at DESC, id DESC`,
    [failureId],
  );
  const traces = await listLlmTracesForFailure(client, failureId);

  return {
    ...mapFailure(failureRow),
    diagnosis:
      diagnosisResult.rows[0] === undefined
        ? null
        : mapDiagnosis(diagnosisResult.rows[0]),
    patches: patchesResult.rows.map(mapPatch),
    replays: replaysResult.rows.map(mapReplayRow),
    auditEvents: auditResult.rows.map(mapAuditEvent),
    traces,
  };
}

function buildListWhere(filters: FailureListFilters): {
  sql: string;
  params: unknown[];
} | null {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const add = (template: string, value: unknown): void => {
    params.push(value);
    clauses.push(template.replace("?", `$${params.length}`));
  };
  if (filters.statuses !== null) {
    add("f.status = ANY(?::text[])", filters.statuses);
  }
  if (filters.instanceId !== null) {
    if (!isFailureId(filters.instanceId)) return null;
    add("f.instance_id = ?::uuid", filters.instanceId);
  }
  if (filters.workflowId !== null) add("f.workflow_id = ?", filters.workflowId);
  if (filters.from !== null) add("f.created_at >= ?::timestamptz", filters.from);
  if (filters.to !== null) add("f.created_at <= ?::timestamptz", filters.to);
  return {
    sql: clauses.length === 0 ? "" : `WHERE ${clauses.join(" AND ")}`,
    params,
  };
}

export function createFailuresRepository(
  pool: TenantPool,
): FailureRepository {
  return {
    async list(
      tenantId: string,
      filters: FailureListFilters,
    ): Promise<FailureListRow[]> {
      const where = buildListWhere(filters);
      if (where === null) return [];
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT ${FAILURE_COLUMNS
            .split(",")
            .map((column) => `f.${column.trim()}`)
            .join(", ")},
                  d.failure_class AS latest_diagnosis_class,
                  ${PRIOR_STATE_COLUMNS},
                  ${FAILURE_INSTANCE_LABEL_COLUMN}
           FROM failures f
           LEFT JOIN LATERAL (
             SELECT failure_class
             FROM diagnoses
             WHERE failure_id = f.id
             ORDER BY created_at DESC, id DESC
             LIMIT 1
           ) d ON true
           ${where.sql}
           ORDER BY f.created_at DESC, f.id DESC`,
          where.params,
        );
        return result.rows.map((row) => ({
          ...mapFailure(row),
          latestDiagnosisClass: nullableString(row.latest_diagnosis_class),
        }));
      });
    },

    async findDetail(
      tenantId: string,
      failureId: string,
    ): Promise<FailureDetailData | null> {
      if (!isFailureId(failureId)) return null;
      return tenantScope(pool, tenantId).run((client) =>
        loadDetail(client, failureId),
      );
    },

    async applyStatusTransition(
      input: StatusTransitionInput,
    ): Promise<StatusTransitionResult> {
      if (!isFailureId(input.failureId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const existing = await client.query(
          `SELECT id, status
           FROM failures
           WHERE id = $1
           FOR UPDATE`,
          [input.failureId],
        );
        const current = existing.rows[0];
        if (current === undefined) return { status: "not_found" };
        const rawCurrent = String(current.status ?? "");
        const currentStatus = normalizeStatus(rawCurrent) ?? rawCurrent;
        const expected =
          normalizeStatus(input.expectedStatus) ?? input.expectedStatus;
        if (currentStatus !== expected) {
          return { status: "stale", currentStatus };
        }

        const updated = await client.query(
          `UPDATE failures
           SET status = $2, updated_at = now()
           WHERE id = $1
           RETURNING id`,
          [input.failureId, input.nextStatus],
        );
        if (updated.rows[0] === undefined) return { status: "not_found" };

        const recurrence = await prepareRecurrenceRefresh(client, {
          tenantId: input.tenantId,
          failureId: input.failureId,
        });
        await appendAuditEvent(client, {
          tenantId: input.tenantId,
          actor: "api",
          action: "status_transition",
          payload: {
            failure_id: input.failureId,
            from: currentStatus,
            to: input.nextStatus,
            stage: input.stage,
          },
        });
        if (recurrence !== null) {
          await emitRecurrenceAudits(client, input.tenantId, recurrence.audits);
        }

        const detail = await loadDetail(client, input.failureId);
        if (detail === null) return { status: "not_found" };
        return { status: "ok", failure: detail };
      });
    },
  };
}
