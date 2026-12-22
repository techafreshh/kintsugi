/**
 * Capture persistence (issue #90): all capture SQL lives here and runs under
 * `tenantScope` so forced RLS isolates tenants. The partial unique index on
 * `(instance_id, execution_id)` is the durable idempotency authority.
 */
import type {
  CaptureClaim,
  CaptureClaimAudit,
  CaptureClaimInput,
  CaptureRepository,
} from "../capture/webhook.js";
import {
  computeFailureFingerprint,
  extractLastNodeName,
  resolveErrorClass,
} from "../failures/fingerprint.js";
import type {
  CaptureCompletionInput,
  CaptureFailureRecord,
  CapturePipelineRepository,
} from "../pipeline/capture.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import { appendAuditEvent } from "./audit-repository.js";
import {
  emitRecurrenceAudits,
  prepareFailureRecurrence,
} from "./recurrence-repository.js";
import type { TenantPool, TenantQueryResult } from "./tenant-context.js";
import { tenantScope, type QueryablePool } from "./tenant.js";

export interface CaptureDbPool extends QueryablePool, TenantPool {
  query(text: string, params?: unknown[]): Promise<TenantQueryResult>;
}

export interface CaptureRepositoryWithPipeline extends CaptureRepository, CapturePipelineRepository {}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FAILURE_COLUMNS = `id, tenant_id, instance_id, workflow_id, execution_id,
  status, payload, error_message, artifact_key, payload_object_key,
  timeline, timeline_object_key, execution_object_key, workflow_object_key,
  capture_completed_at, created_at, updated_at`;

function serializePayload(payload: unknown): string {
  try {
    return JSON.stringify(payload) ?? "{}";
  } catch {
    return "{}";
  }
}

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toNullableIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return toIso(value);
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

function mapFailure(row: Record<string, unknown>): CaptureFailureRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    instanceId: nullableString(row.instance_id),
    workflowId: nullableString(row.workflow_id),
    executionId: nullableString(row.execution_id),
    status: String(row.status ?? "new"),
    payload: row.payload ?? {},
    errorMessage: nullableString(row.error_message),
    artifactKey: nullableString(row.artifact_key),
    payloadObjectKey: nullableString(row.payload_object_key),
    timeline: parseTimeline(row.timeline),
    timelineObjectKey: nullableString(row.timeline_object_key),
    executionObjectKey: nullableString(row.execution_object_key),
    workflowObjectKey: nullableString(row.workflow_object_key),
    captureCompletedAt: toNullableIso(row.capture_completed_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function createCaptureRepository(
  pool: CaptureDbPool,
): CaptureRepositoryWithPipeline {
  return {
    async claim(input: CaptureClaimInput): Promise<CaptureClaim> {
      const payload = serializePayload(input.payload);
      const fingerprint = computeFailureFingerprint({
        workflowId: input.workflowId,
        lastNode: extractLastNodeName(null, input.payload),
        errorClass: resolveErrorClass(null, input.payload, input.errorMessage),
      });
      return tenantScope(pool, input.tenantId).run(async (client) => {
        // No application-level tenant predicate: RLS is the isolation authority.
        const inserted = await client.query(
          `INSERT INTO failures (
             id, tenant_id, instance_id, workflow_id, status, payload,
             execution_id, artifact_key, error_message, fingerprint
           ) VALUES (
             $1, $2, $3, $4, 'new', $5::jsonb,
             $6, $7, $8, $9
           )
           ON CONFLICT (instance_id, execution_id)
             WHERE instance_id IS NOT NULL AND execution_id IS NOT NULL
           DO NOTHING
           RETURNING id`,
          [
            input.failureId,
            input.tenantId,
            input.instanceId,
            input.workflowId,
            payload,
            input.executionId,
            input.artifactKey,
            input.errorMessage,
            fingerprint,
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

    async findFailure(
      tenantId: string,
      failureId: string,
    ): Promise<CaptureFailureRecord | null> {
      if (!UUID_PATTERN.test(failureId)) return null;
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT ${FAILURE_COLUMNS}
           FROM failures
           WHERE id = $1
           LIMIT 1`,
          [failureId],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapFailure(row);
      });
    },

    async completeCapture(input: CaptureCompletionInput): Promise<boolean> {
      if (!UUID_PATTERN.test(input.failureId)) return false;
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const existing = await client.query(
          `SELECT status, capture_completed_at, payload_object_key
           FROM failures
           WHERE id = $1
           FOR UPDATE`,
          [input.failureId],
        );
        const current = existing.rows[0];
        if (current === undefined) return false;
        const completedAt = current.capture_completed_at;
        const status = String(current.status ?? "");
        if (completedAt !== null && completedAt !== undefined) return false;
        if (
          status === "diagnosing" &&
          current.payload_object_key !== null &&
          current.payload_object_key !== undefined
        ) {
          return false;
        }

        const updated = await client.query(
          `UPDATE failures
           SET payload = $2::jsonb,
               error_message = $3,
               payload_object_key = $4,
               timeline = $5::jsonb,
               timeline_object_key = $6,
               execution_object_key = $7,
               workflow_object_key = $8,
               workflow_id = COALESCE($9, workflow_id),
               status = 'diagnosing',
               capture_completed_at = now(),
               updated_at = now()
           WHERE id = $1
           RETURNING id`,
          [
            input.failureId,
            serializePayload(input.payload),
            input.errorMessage,
            input.payloadObjectKey,
            serializePayload(input.timeline),
            input.timelineObjectKey,
            input.executionObjectKey,
            input.workflowObjectKey,
            input.workflowId ?? null,
          ],
        );
        if (updated.rows.length === 0) return false;

        const recurrence = await prepareFailureRecurrence(client, {
          tenantId: input.tenantId,
          failureId: input.failureId,
        });
        await appendAuditEvent(client, {
          tenantId: input.tenantId,
          actor: "capture",
          action: "status_transition",
          payload: {
            failure_id: input.failureId,
            from: status,
            to: "diagnosing",
            stage: "capture",
          },
        });
        if (recurrence !== null) {
          await emitRecurrenceAudits(client, input.tenantId, recurrence.audits);
        }
        return true;
      });
    },

    async recordClaimAudit(
      tenantId: string,
      audit: CaptureClaimAudit,
    ): Promise<void> {
      await tenantScope(pool, tenantId).run(async (client) => {
        await appendAuditEvent(client, {
          tenantId,
          actor: audit.actor,
          action: audit.action,
          payload: audit.payload,
        });
      });
    },

    async deleteFailure(tenantId: string, failureId: string): Promise<void> {
      await tenantScope(pool, tenantId).run(async (client) => {
        await client.query("DELETE FROM failures WHERE id = $1", [failureId]);
      });
    },
  };
}
