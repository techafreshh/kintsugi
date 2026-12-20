/**
 * Tolerant normalization of approval queue and mutation payloads (issue #106).
 * Accepts snake_case server fields and camelCase aliases, never throws, and
 * drops malformed entries.
 */
import type {
  ApprovalDiff,
  ApprovalDiffChange,
  ApprovalPatchOp,
  ApprovalQueueItem,
} from "./types.js";
import {
  finiteNumber,
  firstRaw,
  firstString,
  isRecord,
  nonEmptyString,
  normalizeOutcomeToken,
  parseBool,
  stringFrom,
  trimmedString,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";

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

function parseDiffNames(value: unknown): string[] {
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

function parseDiff(value: unknown): ApprovalDiff {
  const empty: ApprovalDiff = { added: [], removed: [], changed: [] };
  if (!isRecord(value)) return empty;
  const changed: ApprovalDiffChange[] = [];
  if (Array.isArray(value.changed)) {
    for (const entry of value.changed) {
      if (!isRecord(entry)) continue;
      const node = firstString(entry, ["name", "node", "node_name", "nodeName"]);
      const path =
        nonEmptyString(firstRaw(entry, ["leafPath", "leaf_path", "path"])) ?? "";
      if (node === null && path === "") continue;
      changed.push({
        node,
        path,
        before: Object.hasOwn(entry, "before") ? entry.before : undefined,
        after: Object.hasOwn(entry, "after") ? entry.after : undefined,
      });
    }
  }
  return {
    added: parseDiffNames(value.added),
    removed: parseDiffNames(value.removed),
    changed,
  };
}

function parsePatchOp(value: unknown): ApprovalPatchOp | null {
  if (!isRecord(value)) return null;
  const op = firstString(value, ["op", "type", "action"]);
  if (op === null) return null;
  const retries = finiteNumber(firstRaw(value, ["retries"]));
  return {
    op,
    nodeId: firstString(value, ["nodeId", "node_id", "node"]),
    path: nonEmptyString(firstRaw(value, ["path"])),
    mode: firstString(value, ["mode"]),
    value: firstRaw(value, ["value", "expression"]),
    retries: retries === null ? null : Math.max(0, Math.round(retries)),
    retryOnFail: parseBool(firstRaw(value, ["retryOnFail", "retry_on_fail"])),
  };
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
  const replay = pickRecord(records, ["replay", "latest_replay", "latestReplay"]);
  const replayOutcome =
    normalizeOutcomeToken(
      stringFrom(records, ["replay_outcome", "replayOutcome"]),
    ) ??
    (replay === null
      ? null
      : normalizeOutcomeToken(
          stringFrom([replay], ["outcome"]) ??
            stringFrom([replay], ["status"]),
        ));
  const replayStatus =
    stringFrom(records, ["replay_status", "replayStatus"]) ??
    (replay === null ? null : stringFrom([replay], ["status"]));

  const diff = parseDiffFrom(records);
  const ops = parseOpsFrom(records);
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
    changedNodes,
    replayOutcome,
    replayStatus,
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
