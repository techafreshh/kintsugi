/**
 * Recurrence persistence queries (issue #413): tenant-scoped row loading,
 * candidate/patch reads, later-failure lookup, and state updates used by the
 * recurrence linker. All SQL lives here; no domain decisions or HTTP shaping.
 */
import {
  fingerprintForFailure,
  type RecurrenceCandidate,
  type RecurrenceFailure,
  type RecurrencePatch,
  type RollbackProposal,
} from "../failures/recurrence.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import type { TenantClient } from "./tenant-context.js";

export interface StoredRecurrenceCandidate extends RecurrenceCandidate {
  hasDiagnosis: boolean;
}

export interface LoadedRecurrenceCurrent {
  failure: RecurrenceFailure;
  hasDiagnosis: boolean;
  storedFingerprint: string | null;
  priorFailureId: string | null;
  rollbackProposal: RollbackProposal | null;
  rollbackProposedAt: string | null;
}

export interface RecurrenceStateUpdate {
  failureId: string;
  fingerprint: string;
  priorFailureId: string | null;
  rollbackProposal: RollbackProposal | null;
  rollbackProposedAt: string | null;
}

const CURRENT_COLUMNS = `id, status, workflow_id, payload, error_message,
  timeline, created_at, fingerprint, prior_failure_id, rollback_proposal,
  rollback_proposed_at`;

const CANDIDATE_COLUMNS = `f.id, f.status, f.workflow_id, f.payload,
  f.error_message, f.timeline, f.created_at,
  d.failure_class AS latest_diagnosis_class,
  CASE WHEN d.failure_id IS NULL THEN false ELSE true END AS has_diagnosis`;

const CANDIDATE_DIAGNOSIS_JOIN = `LEFT JOIN LATERAL (
    SELECT failure_class, failure_id
    FROM diagnoses
    WHERE failure_id = f.id
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  ) d ON true`;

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

function toNullableIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return toIso(value);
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

function parseProposal(value: unknown): RollbackProposal | null {
  const parsed = parseJson(value, null);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  return parsed as RollbackProposal;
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

function mapFailureRow(row: Record<string, unknown>): RecurrenceFailure {
  return {
    id: String(row.id),
    status: String(row.status ?? "new"),
    workflowId: nullableString(row.workflow_id),
    latestDiagnosisClass: nullableString(row.latest_diagnosis_class),
    payload: parseJson(row.payload, {}),
    errorMessage: nullableString(row.error_message),
    timeline: parseTimeline(row.timeline),
    createdAt: toIso(row.created_at),
  };
}

function mapPatch(row: Record<string, unknown>): RecurrencePatch {
  return {
    id: String(row.id),
    failureId: nullableString(row.failure_id),
    status: String(row.status ?? "patch_ready"),
    createdAt: toIso(row.created_at),
  };
}

export async function loadRecurrenceCurrent(
  client: TenantClient,
  failureId: string,
): Promise<LoadedRecurrenceCurrent | null> {
  const result = await client.query(
    `SELECT ${CURRENT_COLUMNS}
     FROM failures
     WHERE id = $1
     FOR UPDATE`,
    [failureId],
  );
  const row = result.rows[0];
  if (row === undefined) return null;

  const diagnosis = await client.query(
    `SELECT failure_class
     FROM diagnoses
     WHERE failure_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [failureId],
  );
  const diagnosisRow = diagnosis.rows[0];
  const failure = mapFailureRow({
    ...row,
    latest_diagnosis_class:
      diagnosisRow === undefined ? null : diagnosisRow.failure_class,
  });
  return {
    failure,
    hasDiagnosis: diagnosisRow !== undefined,
    storedFingerprint: nullableString(row.fingerprint),
    priorFailureId: nullableString(row.prior_failure_id),
    rollbackProposal: parseProposal(row.rollback_proposal),
    rollbackProposedAt: toNullableIso(row.rollback_proposed_at),
  };
}

export async function loadRecurrenceCandidates(
  client: TenantClient,
  current: { id: string; workflowId: string | null },
): Promise<StoredRecurrenceCandidate[]> {
  // A matching fingerprint must share the trimmed workflow id component, so
  // this narrows the scan to relevant history before hashing candidates.
  const result = await client.query(
    `SELECT ${CANDIDATE_COLUMNS}
     FROM failures f
     ${CANDIDATE_DIAGNOSIS_JOIN}
     WHERE f.id <> $1
       AND COALESCE(btrim(f.workflow_id), '') = $2
     ORDER BY f.created_at ASC, f.id ASC`,
    [current.id, (current.workflowId ?? "").trim()],
  );
  const candidates: StoredRecurrenceCandidate[] = result.rows.map((row) => ({
    ...mapFailureRow(row),
    patches: [],
    hasDiagnosis: Boolean(row.has_diagnosis),
  }));
  if (candidates.length === 0) return candidates;

  const patchesResult = await client.query(
    `SELECT id, failure_id, status, created_at
     FROM patches
     WHERE failure_id = ANY($1::uuid[])
     ORDER BY created_at DESC, id DESC`,
    [candidates.map((candidate) => candidate.id)],
  );
  const patchesByFailure = new Map<string, RecurrencePatch[]>();
  for (const row of patchesResult.rows) {
    const patch = mapPatch(row);
    if (patch.failureId === null) continue;
    const existing = patchesByFailure.get(patch.failureId) ?? [];
    existing.push(patch);
    patchesByFailure.set(patch.failureId, existing);
  }
  for (const candidate of candidates) {
    candidate.patches = patchesByFailure.get(candidate.id) ?? [];
  }
  return candidates;
}

/**
 * Returns bounded later same-tenant failures that either match the current
 * final fingerprint, are already linked to the current failure, or match the
 * current failure's stored fingerprint.
 */
export async function loadLaterRecurrenceMatches(
  client: TenantClient,
  current: { id: string; createdAt: string; workflowId: string | null },
  fingerprint: string,
  limit = 200,
): Promise<Array<{ id: string; createdAt: string }>> {
  const result = await client.query(
    `SELECT f.id, f.status, f.workflow_id, f.payload, f.error_message,
            f.timeline, f.created_at, f.fingerprint AS stored_fingerprint,
            f.prior_failure_id, d.failure_class AS latest_diagnosis_class
     FROM failures f
     ${CANDIDATE_DIAGNOSIS_JOIN}
     WHERE (f.created_at > $2::timestamptz
            OR (f.created_at = $2::timestamptz AND f.id > $1::uuid))
       AND (
         f.prior_failure_id = $1::uuid
         OR f.fingerprint = $4
         OR COALESCE(btrim(f.workflow_id), '') = $5
       )
     ORDER BY f.created_at ASC, f.id ASC
     LIMIT $3`,
    [
      current.id,
      current.createdAt,
      limit,
      fingerprint,
      (current.workflowId ?? "").trim(),
    ],
  );
  const matches: Array<{ id: string; createdAt: string }> = [];
  for (const row of result.rows) {
    const failure = mapFailureRow(row);
    const stored = nullableString(row.stored_fingerprint);
    const prior = nullableString(row.prior_failure_id);
    if (
      stored === fingerprint ||
      prior === current.id ||
      fingerprintForFailure(failure) === fingerprint
    ) {
      matches.push({ id: failure.id, createdAt: failure.createdAt });
    }
  }
  return matches;
}

export async function persistRecurrenceState(
  client: TenantClient,
  update: RecurrenceStateUpdate,
): Promise<void> {
  await client.query(
    `UPDATE failures
     SET fingerprint = $2,
         prior_failure_id = $3,
         rollback_proposal = $4::jsonb,
         rollback_proposed_at = $5::timestamptz,
         updated_at = now()
     WHERE id = $1`,
    [
      update.failureId,
      update.fingerprint,
      update.priorFailureId,
      update.rollbackProposal === null
        ? null
        : JSON.stringify(update.rollbackProposal),
      update.rollbackProposedAt,
    ],
  );
}
