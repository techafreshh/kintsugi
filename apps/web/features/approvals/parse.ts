/**
 * Tolerant normalization of approval queue and mutation payloads (issue #106,
 * enriched for #417 review data). Accepts snake_case server fields and
 * camelCase aliases, never throws, and drops malformed entries.
 */
import type {
  ApprovalDiff,
  ApprovalPatchOp,
  ApprovalQueueItem,
} from "./types.js";
import {
  firstRaw,
  firstString,
  isRecord,
  normalizeOutcomeToken,
  stringFrom,
  trimmedString,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import { parseDiagnosis } from "@/features/failures/detail/parse-diagnosis";
import { parseDiff, parsePatchOp } from "@/features/failures/detail/parse-patch";
import { parseReplay } from "@/features/failures/detail/parse-replay";
import { parsePatchValidation } from "@/features/failures/detail/parse-validation";
import type {
  FailureDetailDiagnosis,
  FailureDetailReplay,
} from "@/features/failures/detail/types";

function parseNodeNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const entry of value) {
    const name = isRecord(entry)
      ? firstString(entry, ["name", "node", "node_id", "nodeId"])
      : trimmedString(entry);
    if (name !== null && !names.includes(name)) names.push(name);
  }
  return names;
}

function pickRecord(
  records: readonly UnknownRecord[],
  keys: readonly string[],
): UnknownRecord | null {
  for (const record of records) {
    const value = firstRaw(record, keys);
    if (isRecord(value)) return value;
  }
  return null;
}

function parseDiffFrom(records: readonly UnknownRecord[]): ApprovalDiff {
  let fallback: ApprovalDiff | null = null;
  for (const record of records) {
    const raw = firstRaw(record, ["diff"]);
    if (!isRecord(raw)) continue;
    const parsed = parseDiff(raw);
    if (
      parsed.added.length > 0 ||
      parsed.removed.length > 0 ||
      parsed.changed.length > 0
    ) {
      return parsed;
    }
    fallback ??= parsed;
  }
  return fallback ?? { added: [], removed: [], changed: [] };
}

function parseOpsFrom(records: readonly UnknownRecord[]): ApprovalPatchOp[] {
  let fallback: ApprovalPatchOp[] = [];
  for (const record of records) {
    const raw = firstRaw(record, ["ops"]);
    if (!Array.isArray(raw)) continue;
    const ops: ApprovalPatchOp[] = [];
    for (const entry of raw) {
      const parsed = parsePatchOp(entry);
      if (parsed !== null) ops.push(parsed);
    }
    if (ops.length > 0) return ops;
    fallback = ops;
  }
  return fallback;
}

function parseApprovalsDiagnosis(
  records: readonly UnknownRecord[],
): FailureDetailDiagnosis | null {
  let diagnosis: FailureDetailDiagnosis | null = null;
  for (const record of records) {
    const candidate = firstRaw(record, ["diagnosis"]);
    if (isRecord(candidate)) {
      diagnosis = parseDiagnosis(candidate);
      break;
    }
  }
  let evidenceFallback: unknown[] | null = null;
  for (const record of records) {
    const candidate = firstRaw(record, [
      "evidence",
      "evidence_pointers",
      "evidencePointers",
    ]);
    if (Array.isArray(candidate) && candidate.length > 0) {
      evidenceFallback = candidate;
      break;
    }
  }
  if (evidenceFallback !== null) {
    if (diagnosis === null) {
      diagnosis = parseDiagnosis({ evidence: evidenceFallback });
    } else if (diagnosis.evidence.length === 0) {
      const fallback = parseDiagnosis({ evidence: evidenceFallback });
      if (fallback !== null && fallback.evidence.length > 0) {
        diagnosis = { ...diagnosis, evidence: fallback.evidence };
      }
    }
  }
  return diagnosis;
}

function parseApprovalsReplay(
  records: readonly UnknownRecord[],
): FailureDetailReplay | null {
  const raw = pickRecord(records, [
    "replay_report",
    "replay",
    "latest_replay",
    "latestReplay",
  ]);
  return raw === null ? null : parseReplay(raw, 0);
}

/** Parses one API item into a queue view model; returns null without an id. */
export function parseApprovalItem(value: unknown): ApprovalQueueItem | null {
  if (!isRecord(value)) return null;
  const patch = isRecord(value.patch) ? value.patch : {};
  const nestedPatch = isRecord(patch.patch) ? patch.patch : {};
  const records = [value, patch, nestedPatch];
  const patchId =
    stringFrom(records, ["patch_id", "patchId"]) ??
    firstString(value, ["id"]);
  if (patchId === null) return null;
  const rawId = firstString(value, ["id"]);
  const approvalId =
    stringFrom(records, ["approval_id", "approvalId"]) ??
    (rawId !== null && rawId !== patchId ? rawId : null);
  const status =
    firstString(value, ["status", "patch_status", "patchStatus"]) ??
    stringFrom([patch, nestedPatch], ["status"]) ??
    "unknown";
  const riskLevel = stringFrom(records, ["risk_level", "riskLevel", "risk"]);
  const replay = parseApprovalsReplay(records);
  const replayOutcome =
    normalizeOutcomeToken(
      stringFrom(records, ["replay_outcome", "replayOutcome"]),
    ) ??
    (replay === null
      ? null
      : (normalizeOutcomeToken(replay.outcome) ??
        normalizeOutcomeToken(replay.status)));
  const replayStatus =
    stringFrom(records, ["replay_status", "replayStatus"]) ??
    replay?.status ??
    null;
  const diagnosis = parseApprovalsDiagnosis(records);

  const diff = parseDiffFrom(records);
  const ops = parseOpsFrom(records);
  const validation = parsePatchValidation(records);
  const changedNodes = parseNodeNames(
    firstRaw(value, ["changed_nodes", "changedNodes"]) ??
      firstRaw(patch, ["changed_nodes", "changedNodes"]) ??
      firstRaw(value, ["affected_nodes", "affectedNodes"]) ??
      firstRaw(patch, ["affected_nodes", "affectedNodes"]),
  );

  return {
    id: patchId,
    approvalId,
    failureId: stringFrom(records, ["failure_id", "failureId"]),
    status,
    failureStatus: stringFrom(records, ["failure_status", "failureStatus"]),
    riskLevel: riskLevel === null ? null : riskLevel.toLowerCase(),
    workflowId: stringFrom(records, ["workflow_id", "workflowId"]),
    instanceId: stringFrom(records, ["instance_id", "instanceId"]),
    createdAt: stringFrom(records, ["created_at", "createdAt"]),
    updatedAt: stringFrom(records, ["updated_at", "updatedAt"]),
    publishedAt: stringFrom(records, ["published_at", "publishedAt"]),
    rolledBackAt: stringFrom(records, ["rolled_back_at", "rolledBackAt"]),
    diff,
    ops,
    validation,
    changedNodes,
    replayOutcome,
    replayStatus,
    diagnosis,
    replay,
  };
}

function parseApprovalList(value: unknown): ApprovalQueueItem[] {
  const items: ApprovalQueueItem[] = [];
  for (const entry of value as unknown[]) {
    const parsed = parseApprovalItem(entry);
    if (parsed !== null) items.push(parsed);
  }
  return items;
}

/** Parses `GET /api/approvals`; prefers `approvals`, falls back to `queue`. */
export function parseApprovalsPayload(value: unknown): ApprovalQueueItem[] | null {
  if (Array.isArray(value)) return parseApprovalList(value);
  if (!isRecord(value)) return null;
  if (Array.isArray(value.approvals)) return parseApprovalList(value.approvals);
  if (Array.isArray(value.queue)) return parseApprovalList(value.queue);
  return null;
}

/** Parses a single mutation response body (200 approve/rollback/etc.). */
export function parseApprovalMutationPayload(
  value: unknown,
): ApprovalQueueItem | null {
  return parseApprovalItem(value);
}

/** Extracts a non-empty API `message` field for verbatim error display. */
export function apiMessageFrom(value: unknown): string | null {
  if (!isRecord(value)) return null;
  return firstString(value, ["message"]);
}
