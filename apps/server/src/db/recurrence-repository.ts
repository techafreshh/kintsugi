/**
 * Failure recurrence persistence (issue #413): tenant-scoped SQL that loads a
 * failure plus earlier same-tenant candidates and their patches, delegates the
 * decision to the pure recurrence module, persists the link/rollback proposal,
 * and appends idempotent `failure_linked`/`rollback_proposed` audit events.
 */
import type { CaptureRecurrenceLinker } from "../capture/intake.js";
import {
  decideRecurrence,
  type RecurrenceCandidate,
  type RecurrenceDecision,
  type RecurrenceFailure,
  type RecurrencePatch,
  type RollbackProposal,
} from "../failures/recurrence.js";
import type { TimelineNode } from "../pipeline/timeline.js";
import { appendAuditEvent } from "./audit-repository.js";
import type { TenantClient, TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const CURRENT_COLUMNS = `id, tenant_id, status, workflow_id, payload, error_message,
  timeline, created_at, fingerprint, prior_failure_id, rollback_proposal,
  rollback_proposed_at`;

const CANDIDATE_COLUMNS = `f.id, f.status, f.workflow_id, f.payload,
  f.error_message, f.timeline, f.created_at,
  d.failure_class AS latest_diagnosis_class`;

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

function mapCandidate(row: Record<string, unknown>): RecurrenceCandidate {
  return {
    ...mapFailureRow(row),
    patches: [],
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

function proposalSignature(proposal: RollbackProposal | null): string {
  if (proposal === null) return "";
  return [
    proposal.prior_failure_id ?? "",
    proposal.original_failure_id ?? "",
    proposal.patch_id ?? "",
    proposal.target_patch_id ?? "",
    proposal.target_failure_id ?? "",
    proposal.prior_failure_status ?? "",
    proposal.prior_patch_status ?? "",
    proposal.fingerprint ?? "",
    (proposal.linked_failure_ids ?? []).join(","),
  ].join("|");
}

function auditPayload(
  action: "failure_linked" | "rollback_proposed",
  failureId: string,
  decision: RecurrenceDecision,
): Record<string, unknown> {
  const proposal = decision.rollbackProposal;
  const priorId = decision.priorFailureId;
  const originalId = decision.originalFailureId ?? priorId;
  return {
    target: failureId,
    failure_id: failureId,
    prior_failure_id: priorId,
    linked_failure_id: priorId,
    recurrence_of: priorId,
    previous_failure_id: priorId,
    original_failure_id: originalId,
    first_failure_id: originalId,
    root_failure_id: originalId,
    linked_failure_ids: decision.linkedFailureIds,
    fingerprint: decision.fingerprint,
    prior_failure_status: decision.priorFailureStatus,
    target_failure_id: proposal?.target_failure_id ?? null,
    patch_id: proposal?.patch_id ?? null,
    target_patch_id: proposal?.target_patch_id ?? null,
    prior_patch_id: proposal?.prior_patch_id ?? null,
    prior_patch_status: proposal?.prior_patch_status ?? null,
    rollback_proposed: proposal !== null,
    rollback_proposed_at: proposal?.proposed_at ?? null,
    rollback_proposal: proposal,
    stage: "recurrence",
    action,
    event: action,
  };
}

async function latestDiagnosisClass(
  client: TenantClient,
  failureId: string,
): Promise<string | null> {
  const result = await client.query(
    `SELECT failure_class
     FROM diagnoses
     WHERE failure_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [failureId],
  );
  return nullableString(result.rows[0]?.failure_class);
}

async function loadCandidates(
  client: TenantClient,
  currentId: string,
): Promise<RecurrenceCandidate[]> {
  const result = await client.query(
    `SELECT ${CANDIDATE_COLUMNS}
     FROM failures f
     LEFT JOIN LATERAL (
       SELECT failure_class
       FROM diagnoses
       WHERE failure_id = f.id
       ORDER BY created_at DESC, id DESC
       LIMIT 1
     ) d ON true
     WHERE f.id <> $1
     ORDER BY f.created_at ASC, f.id ASC`,
    [currentId],
  );
  const candidates = result.rows.map(mapCandidate);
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

export interface LinkFailureRecurrenceInput {
  tenantId: string;
  failureId: string;
  now?: string | Date;
}

/**
 * Links one failure inside the caller's tenant transaction. Idempotent: no
 * row update or audit append happens when the link, fingerprint, and proposal
 * target are unchanged.
 */
export async function linkFailureRecurrence(
  client: TenantClient,
  input: LinkFailureRecurrenceInput,
): Promise<RecurrenceDecision | null> {
  const currentResult = await client.query(
    `SELECT ${CURRENT_COLUMNS}
     FROM failures
     WHERE id = $1
     FOR UPDATE`,
    [input.failureId],
  );
  const row = currentResult.rows[0];
  if (row === undefined) return null;

  const diagnosisClass = await latestDiagnosisClass(client, input.failureId);
  const current: RecurrenceFailure = {
    ...mapFailureRow(row),
    latestDiagnosisClass: diagnosisClass,
  };
  const candidates = await loadCandidates(client, input.failureId);
  const decision = decideRecurrence({
    current,
    candidates,
    now: input.now,
  });

  const existingFingerprint = nullableString(row.fingerprint);
  const existingPriorId = nullableString(row.prior_failure_id);
  const existingProposal = parseProposal(row.rollback_proposal);
  const existingProposedAt = toNullableIso(row.rollback_proposed_at);

  const nextPriorId =
    decision.rollbackProposal === null ? null : decision.priorFailureId;
  const nextProposal = decision.rollbackProposal;
  const fingerprintChanged = existingFingerprint !== decision.fingerprint;
  const linkChanged =
    nextPriorId !== null &&
    (existingPriorId !== nextPriorId ||
      existingFingerprint !== decision.fingerprint);
  const proposalChanged =
    nextProposal !== null &&
    (proposalSignature(existingProposal) !== proposalSignature(nextProposal) ||
      existingPriorId !== nextPriorId ||
      existingFingerprint !== decision.fingerprint);
  const nextProposedAt =
    nextProposal === null
      ? null
      : proposalChanged
        ? nextProposal.proposed_at
        : existingProposedAt ?? nextProposal.proposed_at;

  const needsUpdate =
    fingerprintChanged ||
    existingPriorId !== nextPriorId ||
    proposalSignature(existingProposal) !== proposalSignature(nextProposal) ||
    existingProposedAt !== nextProposedAt;

  if (!needsUpdate) return decision;

  await client.query(
    `UPDATE failures
     SET fingerprint = $2,
         prior_failure_id = $3,
         rollback_proposal = $4::jsonb,
         rollback_proposed_at = $5::timestamptz,
         updated_at = now()
     WHERE id = $1`,
    [
      input.failureId,
      decision.fingerprint,
      nextPriorId,
      nextProposal === null ? null : JSON.stringify(nextProposal),
      nextProposedAt,
    ],
  );

  if (linkChanged && nextProposal !== null) {
    await appendAuditEvent(client, {
      tenantId: input.tenantId,
      actor: "recurrence",
      action: "failure_linked",
      payload: auditPayload("failure_linked", input.failureId, decision),
    });
  }
  if (proposalChanged && nextProposal !== null) {
    await appendAuditEvent(client, {
      tenantId: input.tenantId,
      actor: "recurrence",
      action: "rollback_proposed",
      payload: auditPayload("rollback_proposed", input.failureId, decision),
    });
  }
  return decision;
}

/** Builds the intake-time recurrence linker over a tenant-scoped pool. */
export function createRecurrenceLinker(
  pool: TenantPool,
): CaptureRecurrenceLinker {
  return async (input) => {
    await tenantScope(pool, input.tenantId).run((client) =>
      linkFailureRecurrence(client, {
        tenantId: input.tenantId,
        failureId: input.failureId,
      }),
    );
  };
}
