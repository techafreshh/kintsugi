/**
 * Tolerant normalization of recurrence link and rollback proposal fields on
 * failure detail payloads (issue #413). Accepts snake_case/camelCase aliases
 * and nested `recurrence`/`rollback_proposal` objects; never throws.
 */
import {
  firstRaw,
  isRecord,
  parseBool,
  stringArray,
  trimmedString,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import type {
  FailureDetailPriorFailure,
  FailureDetailRecurrence,
  FailureDetailRollbackProposal,
} from "@/features/failures/detail/types";

function recordFrom(
  record: UnknownRecord,
  keys: readonly string[],
): UnknownRecord | null {
  for (const key of keys) {
    const value = record[key];
    if (isRecord(value)) return value;
  }
  return null;
}

function stringFromRecords(
  records: readonly UnknownRecord[],
  keys: readonly string[],
): string | null {
  for (const record of records) {
    for (const key of keys) {
      const value = trimmedString(record[key]);
      if (value !== null) return value;
    }
  }
  return null;
}

function stringsFromRecords(
  records: readonly UnknownRecord[],
  keys: readonly string[],
): string[] {
  for (const record of records) {
    for (const key of keys) {
      if (!Object.hasOwn(record, key)) continue;
      const values = stringArray(record[key]);
      if (values.length > 0) return values;
    }
  }
  return [];
}

function boolFromRecords(
  records: readonly UnknownRecord[],
  keys: readonly string[],
): boolean | null {
  for (const record of records) {
    for (const key of keys) {
      if (!Object.hasOwn(record, key)) continue;
      const parsed = parseBool(record[key]);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

function parseRollbackProposal(
  value: unknown,
): FailureDetailRollbackProposal | null {
  if (!isRecord(value)) return null;
  const patchId = stringFromRecords([value], [
    "patch_id",
    "patchId",
    "target_patch_id",
    "targetPatchId",
    "prior_patch_id",
    "priorPatchId",
  ]);
  return {
    status: stringFromRecords([value], ["status"]) ?? "proposed",
    action: stringFromRecords([value], ["action"]) ?? "rollback",
    reason: stringFromRecords([value], ["reason"]),
    failureId: stringFromRecords([value], ["failure_id", "failureId"]),
    priorFailureId: stringFromRecords([value], [
      "prior_failure_id",
      "priorFailureId",
      "linked_failure_id",
      "linkedFailureId",
    ]),
    originalFailureId: stringFromRecords([value], [
      "original_failure_id",
      "originalFailureId",
      "first_failure_id",
      "firstFailureId",
      "root_failure_id",
      "rootFailureId",
    ]),
    linkedFailureIds: stringsFromRecords([value], [
      "linked_failure_ids",
      "linkedFailureIds",
    ]),
    targetFailureId: stringFromRecords([value], [
      "target_failure_id",
      "targetFailureId",
    ]),
    priorFailureStatus: stringFromRecords([value], [
      "prior_failure_status",
      "priorFailureStatus",
    ]),
    patchId,
    targetPatchId:
      stringFromRecords([value], ["target_patch_id", "targetPatchId"]) ??
      patchId,
    priorPatchId:
      stringFromRecords([value], ["prior_patch_id", "priorPatchId"]) ??
      patchId,
    priorPatchStatus: stringFromRecords([value], [
      "prior_patch_status",
      "priorPatchStatus",
      "patch_status",
      "patchStatus",
    ]),
    fingerprint: stringFromRecords([value], ["fingerprint"]),
    rollbackEndpoint: stringFromRecords([value], [
      "rollback_endpoint",
      "rollbackEndpoint",
    ]),
    proposedAt: stringFromRecords([value], [
      "proposed_at",
      "proposedAt",
      "created_at",
      "createdAt",
    ]),
    requiresApproval:
      boolFromRecords([value], ["requires_approval", "requiresApproval"]) ??
      true,
    message: stringFromRecords([value], ["message"]),
  };
}

function proposalFromSource(value: unknown): FailureDetailRollbackProposal | null {
  if (!isRecord(value)) return null;
  return parseRollbackProposal(value);
}

function parsePriorFailure(
  records: readonly UnknownRecord[],
): FailureDetailPriorFailure | null {
  for (const record of records) {
    for (const key of ["prior_failure", "priorFailure"]) {
      const raw = record[key];
      if (!isRecord(raw)) continue;
      const id = stringFromRecords([raw], ["id", "failure_id", "failureId"]);
      if (id === null) continue;
      return {
        id,
        status: stringFromRecords([raw], ["status"]),
        patchId: stringFromRecords([raw], [
          "patch_id",
          "patchId",
          "target_patch_id",
          "targetPatchId",
        ]),
        patchStatus: stringFromRecords([raw], [
          "patch_status",
          "patchStatus",
        ]),
        fingerprint: stringFromRecords([raw], ["fingerprint"]),
      };
    }
  }
  return null;
}

/** Parses recurrence/rollback fields from one failure detail payload. */
export function parseRecurrence(value: unknown): FailureDetailRecurrence | null {
  if (!isRecord(value)) return null;
  const nested = recordFrom(value, ["recurrence"]);
  const nestedRecord = nested ?? {};
  const records = nested === null ? [value] : [value, nested];
  const rawProposal =
    firstRaw(value, ["rollback_proposal", "rollbackProposal"]) ??
    firstRaw(nestedRecord, ["rollback_proposal", "rollbackProposal"]);
  let rollbackProposal = proposalFromSource(rawProposal);

  const priorFailureId =
    stringFromRecords(records, [
      "prior_failure_id",
      "priorFailureId",
      "linked_failure_id",
      "linkedFailureId",
      "recurrence_of",
      "recurrenceOf",
      "previous_failure_id",
      "previousFailureId",
    ]) ??
    rollbackProposal?.priorFailureId ??
    null;
  const originalFailureId =
    stringFromRecords(records, [
      "original_failure_id",
      "originalFailureId",
      "first_failure_id",
      "firstFailureId",
      "root_failure_id",
      "rootFailureId",
    ]) ??
    rollbackProposal?.originalFailureId ??
    priorFailureId;
  const explicitLinkedIds = stringsFromRecords(records, [
    "linked_failure_ids",
    "linkedFailureIds",
  ]);
  const linkedFailureIds =
    explicitLinkedIds.length > 0
      ? explicitLinkedIds
      : rollbackProposal !== null &&
          rollbackProposal.linkedFailureIds.length > 0
        ? rollbackProposal.linkedFailureIds
        : priorFailureId === null
          ? []
          : [priorFailureId];
  const rollbackPatchId =
    stringFromRecords(records, [
      "rollback_patch_id",
      "rollbackPatchId",
      "rollback_target_patch_id",
      "rollbackTargetPatchId",
      "target_patch_id",
      "targetPatchId",
    ]) ??
    rollbackProposal?.patchId ??
    null;
  const explicitRollbackProposed = boolFromRecords(records, [
    "rollback_proposed",
    "rollbackProposed",
  ]);
  const rollbackProposed =
    explicitRollbackProposed ??
    (rollbackProposal !== null || rollbackPatchId !== null);
  const fingerprint =
    stringFromRecords(records, ["fingerprint"]) ??
    rollbackProposal?.fingerprint ??
    null;
  const rollbackProposedAt =
    stringFromRecords(records, [
      "rollback_proposed_at",
      "rollbackProposedAt",
      "proposed_at",
      "proposedAt",
    ]) ??
    rollbackProposal?.proposedAt ??
    null;
  const priorFailure = parsePriorFailure(records);

  if (rollbackProposal === null && rollbackProposed) {
    rollbackProposal = {
      status: "proposed",
      action: "rollback",
      reason: "recurrence",
      failureId: stringFromRecords([value], ["id", "failure_id", "failureId"]),
      priorFailureId,
      originalFailureId,
      linkedFailureIds,
      targetFailureId: null,
      priorFailureStatus: null,
      patchId: rollbackPatchId,
      targetPatchId: rollbackPatchId,
      priorPatchId: rollbackPatchId,
      priorPatchStatus: null,
      fingerprint,
      rollbackEndpoint: null,
      proposedAt: rollbackProposedAt,
      requiresApproval: true,
      message: null,
    };
  }

  if (
    priorFailureId === null &&
    rollbackProposal === null &&
    !rollbackProposed &&
    rollbackPatchId === null &&
    linkedFailureIds.length === 0
  ) {
    return null;
  }

  return {
    priorFailureId,
    originalFailureId,
    linkedFailureIds,
    fingerprint,
    rollbackProposed,
    rollbackProposedAt,
    rollbackPatchId,
    rollbackProposal,
    ...(priorFailure !== null ? { priorFailure } : {}),
  };
}
