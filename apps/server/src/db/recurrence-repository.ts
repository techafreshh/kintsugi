/**
 * Failure recurrence persistence (issue #413): tenant-scoped orchestration
 * that loads a failure plus earlier same-tenant candidates and their patches,
 * delegates the decision to the pure recurrence module, persists the
 * link/rollback proposal, reconciles later failures when a fingerprint
 * finalizes, and appends idempotent recurrence audit events.
 */
import type { CaptureRecurrenceLinker } from "../capture/intake.js";
import {
  decideRecurrence,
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
} from "./recurrence-store.js";
import type { TenantClient, TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const MAX_RECONCILED_FAILURES = 200;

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

function unlinkAuditPayload(
  failureId: string,
  fingerprint: string,
  previousPriorFailureId: string,
  previousProposal: RollbackProposal | null,
): Record<string, unknown> {
  return {
    target: failureId,
    failure_id: failureId,
    previous_prior_failure_id: previousPriorFailureId,
    prior_failure_id: null,
    linked_failure_id: null,
    recurrence_of: null,
    previous_failure_id: null,
    original_failure_id: null,
    linked_failure_ids: [],
    fingerprint,
    rollback_proposed: false,
    rollback_proposal: null,
    previous_rollback_proposal: previousProposal,
    rollback_withdrawn: previousProposal !== null,
    stage: "recurrence",
    action: "failure_unlinked",
    event: "failure_unlinked",
  };
}

interface ApplyRecurrenceResult {
  failure: RecurrenceFailure;
  decision: RecurrenceDecision;
  triggerReconcile: boolean;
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

  const candidates = await loadRecurrenceCandidates(client, failureId);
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
    nextPriorId = existingPriorId;
    nextProposal = existingProposal;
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

  if (linkChanged && nextProposal !== null) {
    await appendAuditEvent(client, {
      tenantId,
      actor: "recurrence",
      action: "failure_linked",
      payload: auditPayload("failure_linked", failureId, decision),
    });
  }
  if (proposalChanged && nextProposal !== null) {
    await appendAuditEvent(client, {
      tenantId,
      actor: "recurrence",
      action: "rollback_proposed",
      payload: auditPayload("rollback_proposed", failureId, decision),
    });
  }
  if (linkCleared) {
    await appendAuditEvent(client, {
      tenantId,
      actor: "recurrence",
      action: "failure_unlinked",
      payload: unlinkAuditPayload(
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
export async function linkFailureRecurrence(
  client: TenantClient,
  input: LinkFailureRecurrenceInput,
): Promise<RecurrenceDecision | null> {
  const initial = await applyRecurrenceForFailure(
    client,
    input.tenantId,
    input.failureId,
    input.now,
    input.reconcileLater === true,
  );
  if (initial === null) return null;

  if (initial.triggerReconcile) {
    const visited = new Set<string>([input.failureId]);
    const queue = await loadLaterRecurrenceMatches(
      client,
      {
        id: initial.failure.id,
        createdAt: initial.failure.createdAt,
      },
      initial.decision.fingerprint,
    );
    let processed = 0;
    while (queue.length > 0 && processed < MAX_RECONCILED_FAILURES) {
      const nextId = queue.shift();
      if (nextId === undefined || visited.has(nextId)) continue;
      visited.add(nextId);
      processed += 1;
      const result = await applyRecurrenceForFailure(
        client,
        input.tenantId,
        nextId,
        input.now,
        false,
      );
      if (result === null || !result.triggerReconcile) continue;
      const more = await loadLaterRecurrenceMatches(
        client,
        {
          id: result.failure.id,
          createdAt: result.failure.createdAt,
        },
        result.decision.fingerprint,
      );
      for (const id of more) {
        if (!visited.has(id)) queue.push(id);
      }
    }
  }

  return initial.decision;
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
