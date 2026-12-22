/**
 * Pure approvals queue reducers (issue #106): visible selection, in-place
 * success updates, row removal for send-back/dismiss, and row feedback maps.
 * Failures leave the current rows untouched.
 */
import {
  canonicalActionStatus,
  isApprovalQueueVisible,
} from "@/features/approvals/actions";
import type {
  ApprovalAction,
  ApprovalDiff,
  ApprovalQueueItem,
  ApprovalRowFeedback,
} from "./types.js";

export interface ApprovalActionResultShape {
  item: ApprovalQueueItem | null;
  status?: string;
}

/** Keeps awaiting-decision and rollbackable rows, deduped by patch id. */
export function visibleApprovalQueue(
  items: readonly ApprovalQueueItem[],
): ApprovalQueueItem[] {
  const seen = new Set<string>();
  const visible: ApprovalQueueItem[] = [];
  for (const item of items) {
    if (!isApprovalQueueVisible(item.status)) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    visible.push(item);
  }
  return visible;
}

function hasDiff(diff: ApprovalDiff): boolean {
  return (
    diff.added.length > 0 ||
    diff.removed.length > 0 ||
    diff.changed.length > 0
  );
}

function mergeItem(
  existing: ApprovalQueueItem,
  incoming: ApprovalQueueItem | null,
  status: string,
): ApprovalQueueItem {
  if (incoming === null) return { ...existing, status };
  return {
    ...existing,
    approvalId: incoming.approvalId ?? existing.approvalId,
    failureId: incoming.failureId ?? existing.failureId,
    status,
    failureStatus: incoming.failureStatus ?? existing.failureStatus,
    riskLevel: incoming.riskLevel ?? existing.riskLevel,
    workflowId: incoming.workflowId ?? existing.workflowId,
    instanceId: incoming.instanceId ?? existing.instanceId,
    createdAt: incoming.createdAt ?? existing.createdAt,
    updatedAt: incoming.updatedAt ?? existing.updatedAt,
    publishedAt: incoming.publishedAt ?? existing.publishedAt,
    rolledBackAt: incoming.rolledBackAt ?? existing.rolledBackAt,
    diff: hasDiff(incoming.diff) ? incoming.diff : existing.diff,
    ops: incoming.ops.length > 0 ? incoming.ops : existing.ops,
    changedNodes:
      incoming.changedNodes.length > 0
        ? incoming.changedNodes
        : existing.changedNodes,
    replayOutcome: incoming.replayOutcome ?? existing.replayOutcome,
    replayStatus: incoming.replayStatus ?? existing.replayStatus,
    diagnosis: incoming.diagnosis ?? existing.diagnosis,
    replay: incoming.replay ?? existing.replay,
  };
}

/** Narrows the visible queue to one selected patch when it is present. */
export function filterApprovalQueueByPatch(
  items: readonly ApprovalQueueItem[],
  selectedPatchId: string | null,
): ApprovalQueueItem[] {
  const target = selectedPatchId?.trim() ?? "";
  if (target === "") return [...items];
  const selected = items.filter((item) => item.id === target);
  return selected.length > 0 ? selected : [...items];
}

/**
 * Applies one successful mutation: approve/rollback replace the row with the
 * returned status; send-back/dismiss (or any non-visible result) removes it.
 */
export function applyApprovalSuccess(
  items: readonly ApprovalQueueItem[],
  patchId: string,
  action: ApprovalAction,
  result: ApprovalActionResultShape,
): ApprovalQueueItem[] {
  const parsedStatus =
    result.item !== null && result.item.status !== "unknown"
      ? result.item.status
      : null;
  const nextStatus =
    parsedStatus ?? result.status ?? canonicalActionStatus(action);
  if (
    action === "send_back" ||
    action === "dismiss" ||
    !isApprovalQueueVisible(nextStatus)
  ) {
    return items.filter((item) => item.id !== patchId);
  }
  let found = false;
  const next: ApprovalQueueItem[] = [];
  for (const item of items) {
    if (item.id !== patchId) {
      next.push(item);
      continue;
    }
    found = true;
    next.push(mergeItem(item, result.item, nextStatus));
  }
  if (!found && result.item !== null && isApprovalQueueVisible(nextStatus)) {
    next.push({ ...result.item, status: nextStatus });
  }
  return next;
}

/** Failure path contract: rows are never optimistically changed. */
export function applyApprovalFailure(
  items: ApprovalQueueItem[],
): ApprovalQueueItem[] {
  return items;
}

export function setApprovalFeedback(
  feedback: Readonly<Record<string, ApprovalRowFeedback>>,
  entry: ApprovalRowFeedback,
): Record<string, ApprovalRowFeedback> {
  return { ...feedback, [entry.patchId]: entry };
}

export function clearApprovalFeedback(
  feedback: Readonly<Record<string, ApprovalRowFeedback>>,
  patchId: string,
): Record<string, ApprovalRowFeedback> {
  if (!(patchId in feedback)) return feedback as Record<string, ApprovalRowFeedback>;
  const next = { ...feedback };
  delete next[patchId];
  return next;
}
