/** Presentation helpers for the approvals queue screen (no React imports). */
import {
  formatPatchOpTarget,
  outcomeBadgeVariant,
  outcomeLabel,
  riskBadgeVariant,
  riskLabel,
} from "@/features/failures/detail/format";
import type { StatusBadgeVariant } from "@/features/failures/list/status";
import type { ApprovalDiff, ApprovalPatchOp, ApprovalQueueItem } from "./types.js";

export {
  formatPatchOpDetail,
  formatPatchOpTarget,
  outcomeBadgeVariant,
  outcomeLabel,
  riskBadgeVariant,
  riskLabel,
} from "@/features/failures/detail/format";
export {
  normalizeStatusKey,
  statusBadgeVariant,
  statusLabel,
} from "@/features/failures/list/status";
export {
  normalizePatchStatusKey,
  patchStatusBadgeVariant,
  patchStatusLabel,
} from "@/features/failures/patch-status";

export interface ApprovalDiffCounts {
  total: number;
  added: number;
  removed: number;
  changed: number;
}

export function approvalDiffCounts(diff: ApprovalDiff): ApprovalDiffCounts {
  const added = diff.added.length;
  const removed = diff.removed.length;
  const changed = diff.changed.length;
  return { total: added + removed + changed, added, removed, changed };
}

export function approvalDiffCountLabel(total: number): string {
  return `${total} ${total === 1 ? "change" : "changes"}`;
}

export function approvalOpCountLabel(count: number): string {
  return `${count} ${count === 1 ? "op" : "ops"}`;
}

/** Unique monospace labels for changed nodes and allowlisted operations. */
export function approvalTargetLabels(
  item: Pick<ApprovalQueueItem, "diff" | "ops" | "changedNodes">,
): string[] {
  const labels: string[] = [];
  const push = (value: string | null): void => {
    const trimmed = value?.trim() ?? "";
    if (trimmed !== "" && !labels.includes(trimmed)) labels.push(trimmed);
  };
  for (const node of item.changedNodes) push(node);
  for (const name of item.diff.added) push(name);
  for (const name of item.diff.removed) push(name);
  for (const change of item.diff.changed) {
    push(change.node !== null ? change.node : change.path);
  }
  for (const op of item.ops) push(opSummaryLabel(op));
  return labels;
}

export function opSummaryLabel(op: ApprovalPatchOp): string {
  const target = formatPatchOpTarget(op);
  return target === "—" ? op.op : `${op.op} · ${target}`;
}

export interface ApprovalReplaySummary {
  label: string;
  variant: StatusBadgeVariant;
}

/** Replay outcome badge; falls back to queued/in-flight status, then none. */
export function approvalReplaySummary(
  item: Pick<ApprovalQueueItem, "replayOutcome" | "replayStatus">,
): ApprovalReplaySummary {
  const token = item.replayOutcome ?? item.replayStatus;
  if (token === null || token.trim() === "") {
    return { label: "No replay", variant: "outline" };
  }
  return {
    label: `Replay ${outcomeLabel(token)}`,
    variant: outcomeBadgeVariant(token),
  };
}
