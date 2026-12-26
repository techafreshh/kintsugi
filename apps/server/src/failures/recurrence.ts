/**
 * Pure recurrence domain (issue #413): reuses the canonical failure
 * fingerprint to link a new failure to earlier same-fingerprint failures in
 * the same tenant and builds an advisory rollback proposal targeting the best
 * prior patch. Framework-, SQL-, and I/O-free.
 */
import type { TimelineNode } from "../pipeline/timeline.js";
import {
  computeFailureFingerprint,
  extractLastNodeName,
  resolveErrorClass,
} from "./fingerprint.js";

export interface RecurrenceFailure {
  id: string;
  status: string;
  workflowId: string | null;
  latestDiagnosisClass: string | null;
  payload: unknown;
  errorMessage: string | null;
  timeline: TimelineNode[] | null;
  createdAt: string;
}

export interface RecurrencePatch {
  id: string;
  failureId: string | null;
  status: string;
  createdAt: string;
}

export interface RecurrenceCandidate extends RecurrenceFailure {
  patches?: readonly RecurrencePatch[];
}

export interface RollbackProposal {
  status: "proposed";
  action: "rollback";
  reason: "recurrence";
  failure_id: string;
  prior_failure_id: string;
  original_failure_id: string;
  linked_failure_ids: string[];
  target_failure_id: string;
  prior_failure_status: string;
  patch_id: string | null;
  target_patch_id: string | null;
  prior_patch_id: string | null;
  prior_patch_status: string | null;
  fingerprint: string;
  rollback_endpoint: string | null;
  proposed_at: string;
  created_at: string;
  requires_approval: true;
  message: string;
}

export interface RecurrenceDecision {
  fingerprint: string;
  priorFailureId: string | null;
  originalFailureId: string | null;
  linkedFailureIds: string[];
  priorFailureStatus: string | null;
  rollbackProposal: RollbackProposal | null;
}

export interface DecideRecurrenceInput {
  current: RecurrenceFailure;
  candidates: readonly RecurrenceCandidate[];
  now?: string | Date;
}

/** Computes the canonical fingerprint for a failure's identifying inputs. */
export function fingerprintForFailure(failure: RecurrenceFailure): string {
  return computeFailureFingerprint({
    workflowId: failure.workflowId,
    lastNode: extractLastNodeName(failure.timeline, failure.payload),
    errorClass: resolveErrorClass(
      failure.latestDiagnosisClass,
      failure.payload,
      failure.errorMessage,
    ),
  });
}

export type TimedFailure = Pick<RecurrenceFailure, "id" | "createdAt">;

/** Orders failures chronologically by parsed timestamp, then id. */
export function compareTimestamps(
  left: TimedFailure,
  right: TimedFailure,
): number {
  const leftMs = Date.parse(left.createdAt);
  const rightMs = Date.parse(right.createdAt);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs)) {
    if (leftMs !== rightMs) return leftMs - rightMs;
  } else if (left.createdAt !== right.createdAt) {
    return left.createdAt < right.createdAt ? -1 : 1;
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function isEarlier(candidate: TimedFailure, current: TimedFailure): boolean {
  const comparison = compareTimestamps(candidate, current);
  if (comparison !== 0) return comparison < 0;
  return candidate.id !== current.id;
}

const PATCH_PRIORITY: Readonly<Record<string, number>> = {
  published: 0,
  verified: 0,
  awaiting_approval: 1,
  approved: 1,
  patch_ready: 2,
  patched: 2,
};

const TERMINAL_PATCH_STATUSES: ReadonlySet<string> = new Set([
  "rejected",
  "dismissed",
  "rolled_back",
  "sent_back",
]);

function normalizePatchStatus(status: string): string {
  return status.trim().toLowerCase().replace(/[-\s]+/g, "_");
}

/**
 * Terminal patches (including never-published `sent_back` patches) cannot be
 * rolled back, so they are never rollback targets.
 */
export function isTerminalPatchStatus(status: string): boolean {
  return TERMINAL_PATCH_STATUSES.has(normalizePatchStatus(status));
}

function patchPriority(status: string): number {
  return PATCH_PRIORITY[normalizePatchStatus(status)] ?? 3;
}

interface RankedPatch {
  patch: RecurrencePatch;
  failure: RecurrenceCandidate;
}

function comparePatches(left: RankedPatch, right: RankedPatch): number {
  const priority =
    patchPriority(left.patch.status) - patchPriority(right.patch.status);
  if (priority !== 0) return priority;
  const leftMs = Date.parse(left.patch.createdAt);
  const rightMs = Date.parse(right.patch.createdAt);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
    return rightMs - leftMs;
  }
  if (left.patch.createdAt !== right.patch.createdAt) {
    return left.patch.createdAt < right.patch.createdAt ? 1 : -1;
  }
  return left.patch.id < right.patch.id ? 1 : left.patch.id > right.patch.id ? -1 : 0;
}

function resolvedNow(now: string | Date | undefined): string {
  if (now instanceof Date && Number.isFinite(now.getTime())) {
    return now.toISOString();
  }
  if (typeof now === "string" && now.trim() !== "") {
    const parsed = new Date(now);
    if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

function selectTargetPatch(
  matching: readonly RecurrenceCandidate[],
): RankedPatch | null {
  const ranked: RankedPatch[] = [];
  for (const failure of matching) {
    for (const patch of failure.patches ?? []) {
      if (isTerminalPatchStatus(patch.status)) continue;
      ranked.push({ patch, failure });
    }
  }
  if (ranked.length === 0) return null;
  ranked.sort(comparePatches);
  return ranked[0] ?? null;
}

function buildProposal(
  current: RecurrenceFailure,
  matching: readonly RecurrenceCandidate[],
  fingerprint: string,
  now: string,
): { decision: RecurrenceDecision; proposal: RollbackProposal } {
  const chronological = [...matching].sort(compareTimestamps);
  const original = chronological[0]!;
  const prior = chronological[chronological.length - 1]!;
  const linkedFailureIds = [...chronological].reverse().map((failure) => failure.id);
  const target = selectTargetPatch(chronological);
  const patchId = target === null ? null : target.patch.id;
  const targetFailureId = target === null ? prior.id : target.failure.id;
  const patchStatus = target === null ? null : target.patch.status;
  const message =
    patchId === null
      ? `Recurring failure matches prior failure ${prior.id}; no prior patch is available for rollback.`
      : `Recurring failure matches prior failure ${prior.id}; rollback of patch ${patchId} is proposed for approval.`;
  const proposal: RollbackProposal = {
    status: "proposed",
    action: "rollback",
    reason: "recurrence",
    failure_id: current.id,
    prior_failure_id: prior.id,
    original_failure_id: original.id,
    linked_failure_ids: linkedFailureIds,
    target_failure_id: targetFailureId,
    prior_failure_status: prior.status,
    patch_id: patchId,
    target_patch_id: patchId,
    prior_patch_id: patchId,
    prior_patch_status: patchStatus,
    fingerprint,
    rollback_endpoint:
      patchId === null
        ? null
        : `/api/patches/${encodeURIComponent(patchId)}/rollback`,
    proposed_at: now,
    created_at: now,
    requires_approval: true,
    message,
  };
  return {
    proposal,
    decision: {
      fingerprint,
      priorFailureId: prior.id,
      originalFailureId: original.id,
      linkedFailureIds,
      priorFailureStatus: prior.status,
      rollbackProposal: proposal,
    },
  };
}

/** Links the current failure to earlier same-fingerprint failures, if any. */
export function decideRecurrence(
  input: DecideRecurrenceInput,
): RecurrenceDecision {
  const { current, candidates } = input;
  const fingerprint = fingerprintForFailure(current);
  const matching = candidates.filter(
    (candidate) =>
      candidate.id !== current.id &&
      isEarlier(candidate, current) &&
      fingerprintForFailure(candidate) === fingerprint,
  );
  if (matching.length === 0) {
    return {
      fingerprint,
      priorFailureId: null,
      originalFailureId: null,
      linkedFailureIds: [],
      priorFailureStatus: null,
      rollbackProposal: null,
    };
  }
  return buildProposal(current, matching, fingerprint, resolvedNow(input.now))
    .decision;
}

export function buildRecurrenceAuditPayload(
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

/** True when a status seam withdrew the targeted patch without changing the link. */
export function isProposalTargetWithdrawal(
  existing: RollbackProposal | null,
  next: RollbackProposal | null,
): boolean {
  if (existing === null || next === null) return false;
  return (
    existing.patch_id !== null &&
    next.patch_id === null &&
    existing.prior_failure_id === next.prior_failure_id &&
    existing.original_failure_id === next.original_failure_id
  );
}

export function proposalTargetIdentity(proposal: RollbackProposal | null): string {
  if (proposal === null) return "";
  return [
    proposal.prior_failure_id ?? "",
    proposal.original_failure_id ?? "",
    proposal.target_failure_id ?? "",
    proposal.patch_id ?? "",
    proposal.target_patch_id ?? "",
  ].join("|");
}

export function proposalStorageSignature(proposal: RollbackProposal | null): string {
  if (proposal === null) return "";
  return [
    proposalSignature(proposal),
    proposal.target_patch_id ?? "",
    proposal.target_failure_id ?? "",
    proposal.message ?? "",
    proposal.rollback_endpoint ?? "",
  ].join("|");
}

export function proposalSignature(proposal: RollbackProposal): string {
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

export function buildUnlinkAuditPayload(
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
