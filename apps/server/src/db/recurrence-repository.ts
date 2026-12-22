/**
 * Failure recurrence persistence (issue #413): tenant-scoped orchestration
 * that loads a failure plus earlier same-tenant candidates and their patches,
 * delegates the decision to the pure recurrence module, persists the
 * link/rollback proposal, reconciles later failures when a fingerprint
 * finalizes, and appends idempotent recurrence audit events.
 */
import type { CaptureRecurrenceLinker } from "../capture/intake.js";
import {
  buildRecurrenceAuditPayload,
  buildUnlinkAuditPayload,
  decideRecurrence,
  fingerprintForFailure,
  type RecurrenceDecision,
  type RecurrenceFailure,
  type RollbackProposal,
} from "../failures/recurrence.js";
import { appendAuditEvent } from "./audit-repository.js";
import {
  loadLaterRecurrenceMatches,
  loadRecurrenceCandidates,
  loadRecurrenceCurrent,
  persistRecurrenceState,
  RECURRENCE_SCAN_LIMIT,
} from "./recurrence-store.js";
import type { TenantClient, TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

export type RecurrenceAuditAction =
  | "failure_linked"
  | "rollback_proposed"
  | "failure_unlinked";

export interface PendingRecurrenceAudit {
  action: RecurrenceAuditAction;
  payload: Record<string, unknown>;
}

export interface PreparedFailureRecurrence {
  decision: RecurrenceDecision;
  audits: PendingRecurrenceAudit[];
}

interface RecurrenceQueueEntry {
  id: string;
  createdAt: string;
}

function compareQueueEntries(
  left: RecurrenceQueueEntry,
  right: RecurrenceQueueEntry,
): number {
  const leftMs = Date.parse(left.createdAt);
  const rightMs = Date.parse(right.createdAt);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
    return leftMs - rightMs;
  }
  if (left.createdAt !== right.createdAt) {
    return left.createdAt < right.createdAt ? -1 : 1;
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function pushSorted(
  queue: RecurrenceQueueEntry[],
  entry: RecurrenceQueueEntry,
): void {
  if (queue.some((existing) => existing.id === entry.id)) return;
  queue.push(entry);
  queue.sort(compareQueueEntries);
}

function proposalTargetIdentity(proposal: RollbackProposal | null): string {
  if (proposal === null) return "";
  return [
    proposal.prior_failure_id ?? "",
    proposal.original_failure_id ?? "",
    proposal.target_failure_id ?? "",
    proposal.patch_id ?? "",
    proposal.target_patch_id ?? "",
  ].join("|");
}

function proposalStorageSignature(proposal: RollbackProposal | null): string {
  if (proposal === null) return "";
  return [
    proposalSignature(proposal),
    proposal.target_patch_id ?? "",
    proposal.target_failure_id ?? "",
    proposal.message ?? "",
    proposal.rollback_endpoint ?? "",
  ].join("|");
}

function proposalSignature(proposal: RollbackProposal): string {
  return [
    proposal.prior_failure_id ?? "",
    proposal.original_failure_id ?? "",
    proposal.patch_id ?? "",
    proposal.prior_failure_status ?? "",
    proposal.prior_patch_status ?? "",
    proposal.fingerprint ?? "",
    (proposal.linked_failure_ids ?? []).join(","),
  ].join("|");
}

interface ApplyRecurrenceResult {
  failure: RecurrenceFailure;
  decision: RecurrenceDecision;
  triggerReconcile: boolean;
  audits: PendingRecurrenceAudit[];
}

async function applyRecurrenceForFailure(
  client: TenantClient,
  tenantId: string,
  failureId: string,
  now: string | Date | undefined,
  forceReconcile: boolean,
): Promise<ApplyRecurrenceResult | null> {
  const loaded = await loadRecurrenceCurrent(client, failureId);
  if (loaded === null) return null;

  const candidates = await loadRecurrenceCandidates(client, {
    id: loaded.failure.id,
    workflowId: loaded.failure.workflowId,
    createdAt: loaded.failure.createdAt,
    fingerprint: fingerprintForFailure(loaded.failure),
    priorFailureId: loaded.priorFailureId,
  });
  const decision = decideRecurrence({
    current: loaded.failure,
    candidates,
    now,
  });

  const existingPriorId = loaded.priorFailureId;
  const existingProposal = loaded.rollbackProposal;
  const existingProposedAt = loaded.rollbackProposedAt;
  const existingPrior =
    existingPriorId === null
      ? undefined
      : candidates.find((candidate) => candidate.id === existingPriorId);
  const existingPriorProvisional =
    existingPrior !== undefined && !existingPrior.hasDiagnosis;

  let nextPriorId: string | null;
  let nextProposal: RollbackProposal | null;
  if (existingPriorId === null) {
    nextPriorId = decision.priorFailureId;
    nextProposal = decision.rollbackProposal;
  } else if (
    !loaded.hasDiagnosis ||
    (existingPriorProvisional && decision.priorFailureId !== existingPriorId)
  ) {
    // Re-link only once a fingerprint finalizes: preserve a provisional link
    // instead of clearing and re-creating it on intermediate pipeline seams.
    // Still refresh the proposal when the decision still targets that prior so
    // a patch landing later becomes the rollback target.
    nextPriorId = existingPriorId;
    nextProposal =
      decision.priorFailureId === existingPriorId
        ? decision.rollbackProposal
        : existingProposal;
  } else {
    nextPriorId = decision.priorFailureId;
    nextProposal = decision.rollbackProposal;
  }

  const sameProposalTarget =
    existingProposal !== null &&
    nextProposal !== null &&
    proposalTargetIdentity(existingProposal) ===
      proposalTargetIdentity(nextProposal);
  const nextProposedAt =
    nextProposal === null
      ? null
      : existingProposedAt !== null && sameProposalTarget
        ? existingProposedAt
        : nextProposal.proposed_at;
  if (nextProposal !== null && sameProposalTarget && nextProposedAt !== null) {
    // Keep the stored JSON timestamps aligned with the preserved column.
    nextProposal = {
      ...nextProposal,
      proposed_at: nextProposedAt,
      created_at: existingProposal.created_at ?? nextProposedAt,
    };
  }

  const fingerprintChanged =
    loaded.storedFingerprint !== decision.fingerprint;
  const linkChanged =
    nextPriorId !== null && existingPriorId !== nextPriorId;
  const linkCleared = existingPriorId !== null && nextPriorId === null;
  const proposalChanged =
    nextProposal !== null &&
    (existingProposal === null ||
      proposalTargetIdentity(existingProposal) !==
        proposalTargetIdentity(nextProposal));
  const stateChanged =
    fingerprintChanged ||
    existingPriorId !== nextPriorId ||
    proposalStorageSignature(existingProposal) !==
      proposalStorageSignature(nextProposal) ||
    existingProposedAt !== nextProposedAt;

  if (stateChanged) {
    await persistRecurrenceState(client, {
      failureId,
      fingerprint: decision.fingerprint,
      priorFailureId: nextPriorId,
      rollbackProposal: nextProposal,
      rollbackProposedAt: nextProposedAt,
    });
  }

  const audits: PendingRecurrenceAudit[] = [];
  if (linkChanged && nextProposal !== null) {
    audits.push({
      action: "failure_linked",
      payload: buildRecurrenceAuditPayload("failure_linked", failureId, decision),
    });
  }
  if (proposalChanged && nextProposal !== null) {
    audits.push({
      action: "rollback_proposed",
      payload: buildRecurrenceAuditPayload("rollback_proposed", failureId, decision),
    });
  }
  if (linkCleared) {
    audits.push({
      action: "failure_unlinked",
      payload: buildUnlinkAuditPayload(
        failureId,
        decision.fingerprint,
        existingPriorId,
        existingProposal,
      ),
    });
  }

  return {
    failure: loaded.failure,
    decision,
    triggerReconcile: fingerprintChanged || linkCleared || forceReconcile,
    audits,
  };
}

export interface LinkFailureRecurrenceInput {
  tenantId: string;
  failureId: string;
  now?: string | Date;
  reconcileLater?: boolean;
}

/**
 * Links one failure inside the caller's tenant transaction. Idempotent: no
 * row update or audit append happens when the link and proposal target are
 * unchanged. When the current failure's fingerprint finalizes (or its link
 * clears), later same-tenant candidates are re-evaluated in the same
 * transaction so reversed completion order converges to the same link.
 */
export async function prepareFailureRecurrence(
  client: TenantClient,
  input: LinkFailureRecurrenceInput,
): Promise<PreparedFailureRecurrence | null> {
  const initial = await applyRecurrenceForFailure(
    client,
    input.tenantId,
    input.failureId,
    input.now,
    input.reconcileLater === true,
  );
  if (initial === null) return null;
  const audits = [...initial.audits];

  if (initial.triggerReconcile) {
    const visited = new Set<string>([input.failureId]);
    const queue: RecurrenceQueueEntry[] = [];
    for (const entry of await loadLaterRecurrenceMatches(
      client,
      {
        id: initial.failure.id,
        createdAt: initial.failure.createdAt,
        workflowId: initial.failure.workflowId,
      },
      initial.decision.fingerprint,
    )) {
      pushSorted(queue, entry);
    }
    let processed = 0;
    while (queue.length > 0 && processed < RECURRENCE_SCAN_LIMIT) {
      const next = queue.shift();
      if (next === undefined || visited.has(next.id)) continue;
      visited.add(next.id);
      processed += 1;
      const result = await applyRecurrenceForFailure(
        client,
        input.tenantId,
        next.id,
        input.now,
        false,
      );
      if (result === null) continue;
      audits.push(...result.audits);
      if (!result.triggerReconcile) continue;
      const more = await loadLaterRecurrenceMatches(
        client,
        {
          id: result.failure.id,
          createdAt: result.failure.createdAt,
          workflowId: result.failure.workflowId,
        },
        result.decision.fingerprint,
      );
      for (const entry of more) {
        if (!visited.has(entry.id)) pushSorted(queue, entry);
      }
    }
  }

  return { decision: initial.decision, audits };
}

export interface RecurrenceRefreshInput {
  tenantId: string;
  failureId: string | null;
}

/**
 * Re-evaluates recurrence for a status-changing write seam: refreshes the
 * linked failure's stored rollback proposal statuses and reconciles later
 * failures in the caller's tenant transaction. Status-only changes preserve
 * proposed timestamps and append no link/proposal audits.
 */
export async function prepareRecurrenceRefresh(
  client: TenantClient,
  input: RecurrenceRefreshInput,
): Promise<PreparedFailureRecurrence | null> {
  if (input.failureId === null) return null;
  return prepareFailureRecurrence(client, {
    tenantId: input.tenantId,
    failureId: input.failureId,
    reconcileLater: true,
  });
}

/**
 * Appends prepared recurrence audits. Callers invoke this only after every
 * failure row lock has been acquired so the tenant audit advisory lock is
 * always taken last (prevents lock-order deadlocks with concurrent writes).
 */
export async function emitRecurrenceAudits(
  client: TenantClient,
  tenantId: string,
  audits: readonly PendingRecurrenceAudit[],
): Promise<void> {
  for (const audit of audits) {
    await appendAuditEvent(client, {
      tenantId,
      actor: "recurrence",
      action: audit.action,
      payload: audit.payload,
    });
  }
}

export async function linkFailureRecurrence(
  client: TenantClient,
  input: LinkFailureRecurrenceInput,
): Promise<RecurrenceDecision | null> {
  const prepared = await prepareFailureRecurrence(client, input);
  if (prepared === null) return null;
  await emitRecurrenceAudits(client, input.tenantId, prepared.audits);
  return prepared.decision;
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
