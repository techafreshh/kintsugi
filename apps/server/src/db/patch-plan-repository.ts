/**
 * Patch planning persistence (issue #96): tenant-scoped failure/diagnosis/
 * patch context reads, locked patch insertion with state-machine-valid
 * `diagnosed -> patching -> patched` (or `patching -> patched`) audit rows,
 * and refusal metadata persistence with no patch row. All SQL under
 * `tenantScope` (RLS); no HTTP or domain-rule logic lives here.
 */
import { normalizeStatus } from "../failures/index.js";
import type {
  PatchPlanFailureContext,
  PatchPlanPersistenceInput,
  PatchPlanRepository,
  PatchRecordOutcome,
  PatchRefusalOutcome,
  PatchRefusalPersistenceInput,
  StoredPatchRecord,
} from "../pipeline/patch-plan.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import { DIAGNOSIS_COLUMNS, mapDiagnosis } from "./diagnosis-mappers.js";
import type { TenantClient, TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FAILURE_COLUMNS = `id, tenant_id, status, payload, error_message,
  timeline, payload_object_key, execution_object_key, workflow_object_key,
  patch_refusal_reason`;

const PATCH_COLUMNS = `id, tenant_id, failure_id, diagnosis_id, status,
  risk_level, patch, created_at, updated_at`;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function parseJson(value: unknown, fallback: unknown = null): unknown {
  if (typeof value !== "string") {
    return value === undefined ? fallback : value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fallback;
  }
}

function parseTimeline(value: unknown): TimelineNode[] | null {
  let parsed: unknown = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;
  const nodes: TimelineNode[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    nodes.push({
      name: String(record.name ?? ""),
      type: String(record.type ?? "unknown"),
      status: String(record.status ?? "unknown"),
      items_in: Number.isFinite(Number(record.items_in))
        ? Number(record.items_in)
        : 0,
      items_out: Number.isFinite(Number(record.items_out))
        ? Number(record.items_out)
        : 0,
      error_message:
        typeof record.error_message === "string" ? record.error_message : null,
    });
  }
  return nodes;
}

function mapPatchRow(row: Record<string, unknown>): StoredPatchRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    failureId: nullableString(row.failure_id),
    diagnosisId: nullableString(row.diagnosis_id),
    status: String(row.status ?? "patch_ready"),
    riskLevel: nullableString(row.risk_level),
    patch: parseJson(row.patch, {}),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function canonicalStatus(value: string): string {
  return normalizeStatus(value) ?? value;
}

async function latestPatch(
  client: TenantClient,
  failureId: string,
): Promise<StoredPatchRecord | null> {
  const result = await client.query(
    `SELECT ${PATCH_COLUMNS}
     FROM patches
     WHERE failure_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [failureId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapPatchRow(row);
}

async function insertTransitionAudit(
  client: TenantClient,
  input: {
    tenantId: string;
    failureId: string;
    from: string;
    to: string;
    patchId: string;
    riskLevel: string;
    sequence: number;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (tenant_id, actor, action, payload, created_at)
     VALUES ($1, 'patch', 'status_transition', $2::jsonb,
             now() + ($3 * interval '1 millisecond'))`,
    [
      input.tenantId,
      JSON.stringify({
        failure_id: input.failureId,
        from: input.from,
        to: input.to,
        stage: "patch",
        patch_id: input.patchId,
        risk_level: input.riskLevel,
      }),
      input.sequence,
    ],
  );
}

export function createPatchPlanRepository(
  pool: TenantPool,
): PatchPlanRepository {
  return {
    async findContext(
      tenantId: string,
      failureId: string,
    ): Promise<PatchPlanFailureContext | null> {
      if (!UUID_PATTERN.test(failureId)) return null;
      return tenantScope(pool, tenantId).run(async (client) => {
        const failureResult = await client.query(
          `SELECT ${FAILURE_COLUMNS}
           FROM failures
           WHERE id = $1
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
        const diagnosisRow = diagnosisResult.rows[0];
        return {
          id: String(failureRow.id),
          tenantId: String(failureRow.tenant_id),
          status: String(failureRow.status ?? ""),
          payload: parseJson(failureRow.payload, {}),
          errorMessage: nullableString(failureRow.error_message),
          timeline: parseTimeline(failureRow.timeline),
          payloadObjectKey: nullableString(failureRow.payload_object_key),
          executionObjectKey: nullableString(failureRow.execution_object_key),
          workflowObjectKey: nullableString(failureRow.workflow_object_key),
          diagnosis:
            diagnosisRow === undefined ? null : mapDiagnosis(diagnosisRow),
          existingPatch: await latestPatch(client, failureId),
          patchRefusalReason: nullableString(failureRow.patch_refusal_reason),
        };
      });
    },

    async recordPatch(
      input: PatchPlanPersistenceInput,
    ): Promise<PatchRecordOutcome> {
      if (!UUID_PATTERN.test(input.failureId)) return { status: "not_found" };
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
        const currentStatus = canonicalStatus(String(current.status ?? ""));
        if (currentStatus === "patched") {
          return {
            status: "already_patched",
            patch: await latestPatch(client, input.failureId),
          };
        }
        if (currentStatus !== "diagnosed" && currentStatus !== "patching") {
          return { status: "invalid_status", currentStatus };
        }

        const inserted = await client.query(
          `INSERT INTO patches (
             tenant_id, failure_id, diagnosis_id, status, risk_level, patch
           ) VALUES ($1, $2, $3, 'patch_ready', $4, $5::jsonb)
           RETURNING ${PATCH_COLUMNS}`,
          [
            input.tenantId,
            input.failureId,
            input.diagnosisId,
            input.riskLevel,
            JSON.stringify(input.patch),
          ],
        );
        const insertedRow = inserted.rows[0];
        if (insertedRow === undefined) {
          throw new Error("patch insert returned no row");
        }
        const record = mapPatchRow(insertedRow);

        let from = currentStatus;
        if (currentStatus === "diagnosed") {
          await client.query(
            `UPDATE failures
             SET status = 'patching', patch_refusal_reason = NULL, updated_at = now()
             WHERE id = $1`,
            [input.failureId],
          );
          await insertTransitionAudit(client, {
            tenantId: input.tenantId,
            failureId: input.failureId,
            from: "diagnosed",
            to: "patching",
            patchId: record.id,
            riskLevel: input.riskLevel,
            sequence: 0,
          });
          from = "patching";
        }
        await client.query(
          `UPDATE failures
           SET status = 'patched', patch_refusal_reason = NULL, updated_at = now()
           WHERE id = $1`,
          [input.failureId],
        );
        await insertTransitionAudit(client, {
          tenantId: input.tenantId,
          failureId: input.failureId,
          from,
          to: "patched",
          patchId: record.id,
          riskLevel: input.riskLevel,
          sequence: currentStatus === "diagnosed" ? 1 : 0,
        });
        return { status: "recorded", patch: record, failureStatus: "patched" };
      });
    },

    async recordRefusal(
      input: PatchRefusalPersistenceInput,
    ): Promise<PatchRefusalOutcome> {
      if (!UUID_PATTERN.test(input.failureId)) return { status: "not_found" };
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const existing = await client.query(
          `SELECT id, status, patch_refusal_reason
           FROM failures
           WHERE id = $1
           FOR UPDATE`,
          [input.failureId],
        );
        const current = existing.rows[0];
        if (current === undefined) return { status: "not_found" };
        const currentStatus = canonicalStatus(String(current.status ?? ""));
        if (currentStatus !== "diagnosed" && currentStatus !== "patching") {
          return { status: "invalid_status", currentStatus };
        }
        if (nullableString(current.patch_refusal_reason) === input.reason) {
          return { status: "unchanged" };
        }
        await client.query(
          `UPDATE failures
           SET patch_refusal_reason = $2, updated_at = now()
           WHERE id = $1`,
          [input.failureId, input.reason],
        );
        await client.query(
          `INSERT INTO audit_events (tenant_id, actor, action, payload)
           VALUES ($1, 'patch', 'patch_refused', $2::jsonb)`,
          [
            input.tenantId,
            JSON.stringify({
              failure_id: input.failureId,
              reason: input.reason,
              refusal_reason: input.reason,
              stage: "patch",
              diagnosis_id: input.diagnosisId,
              risk_level: input.riskLevel,
              ...input.details,
            }),
          ],
        );
        return { status: "recorded" };
      });
    },
  };
}
