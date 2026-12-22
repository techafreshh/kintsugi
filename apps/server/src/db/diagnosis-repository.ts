/**
 * Deterministic diagnosis persistence (issue #94): tenant-scoped failure
 * context reads plus an atomic locked diagnosis write that transitions
 * `diagnosing` → `diagnosed` with one `audit_events` row only when the rule
 * result is conclusive. All SQL lives here under `tenantScope` (RLS).
 */
import {
  normalizeStatus,
  type FailureStatus,
} from "../failures/index.js";
import type {
  DiagnosisFailureContext,
  DiagnosisPersistenceInput,
  DiagnosisRecordOutcome,
  DiagnosisRepository,
} from "../pipeline/diagnose.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import { appendAuditEvent } from "./audit-repository.js";
import {
  emitRecurrenceAudits,
  prepareFailureRecurrence,
} from "./recurrence-repository.js";
import type { TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FAILURE_CONTEXT_COLUMNS = `id, tenant_id, status, payload, error_message,
  timeline, payload_object_key, execution_object_key, workflow_object_key`;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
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

function mapFailure(row: Record<string, unknown>): DiagnosisFailureContext {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    status: String(row.status ?? ""),
    payload: row.payload ?? {},
    errorMessage: nullableString(row.error_message),
    timeline: parseTimeline(row.timeline),
    payloadObjectKey: nullableString(row.payload_object_key),
    executionObjectKey: nullableString(row.execution_object_key),
    workflowObjectKey: nullableString(row.workflow_object_key),
  };
}

function canonicalStatus(value: string): FailureStatus | string {
  return normalizeStatus(value) ?? value;
}

export function createDiagnosisRepository(
  pool: TenantPool,
): DiagnosisRepository {
  return {
    async findFailure(
      tenantId: string,
      failureId: string,
    ): Promise<DiagnosisFailureContext | null> {
      if (!UUID_PATTERN.test(failureId)) return null;
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT ${FAILURE_CONTEXT_COLUMNS}
           FROM failures
           WHERE id = $1
           LIMIT 1`,
          [failureId],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapFailure(row);
      });
    },

    async recordRuleDiagnosis(
      input: DiagnosisPersistenceInput,
    ): Promise<DiagnosisRecordOutcome> {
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
        if (currentStatus === "diagnosed") {
          return { status: "already_diagnosed" };
        }
        if (currentStatus !== "diagnosing") {
          return { status: "invalid_status", currentStatus };
        }

        const result = input.result;
        const affectedNodes =
          input.affectedNodes ??
          result.affected_nodes ??
          result.affectedNodes ??
          [];
        const recommendedFix =
          input.recommendedFix ??
          result.recommended_fix ??
          result.recommendedFix ??
          null;
        const inserted = await client.query(
          `INSERT INTO diagnoses (
             tenant_id, failure_id, failure_class, summary, root_cause,
             confidence, rule_hits, evidence, model, mode, affected_nodes,
             recommended_fix, complex
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11::jsonb,
             $12, $13
           )
           RETURNING id`,
          [
            input.tenantId,
            input.failureId,
            result.failure_class,
            result.root_cause,
            result.root_cause,
            result.confidence,
            JSON.stringify(result.rule_hits),
            JSON.stringify(result.evidence),
            input.model ?? null,
            input.mode ?? null,
            JSON.stringify(affectedNodes),
            recommendedFix,
            input.complex ?? false,
          ],
        );
        const insertedRow = inserted.rows[0];
        if (insertedRow === undefined) {
          throw new Error("diagnosis insert returned no row");
        }
        const diagnosisId = String(insertedRow.id);

        if (result.conclusive) {
          await client.query(
            `UPDATE failures
             SET status = 'diagnosed', updated_at = now()
             WHERE id = $1`,
            [input.failureId],
          );
        }
        const recurrence = await prepareFailureRecurrence(client, {
          tenantId: input.tenantId,
          failureId: input.failureId,
        });
        if (result.conclusive) {
          await appendAuditEvent(client, {
            tenantId: input.tenantId,
            actor: "diagnosis",
            action: "status_transition",
            payload: {
              failure_id: input.failureId,
              from: "diagnosing",
              to: "diagnosed",
              stage: "diagnosis",
              failure_class: result.failure_class,
              rule_hits: result.rule_hits,
              model: input.model ?? null,
              mode: input.mode ?? null,
            },
          });
        }
        if (recurrence !== null) {
          await emitRecurrenceAudits(client, input.tenantId, recurrence.audits);
        }
        if (!result.conclusive) {
          return {
            status: "recorded",
            diagnosisId,
            conclusive: false,
            failureStatus: "diagnosing",
          };
        }
        return {
          status: "recorded",
          diagnosisId,
          conclusive: true,
          failureStatus: "diagnosed",
        };
      });
    },
  };
}
