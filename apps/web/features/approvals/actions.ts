/**
 * Pure approval queue rules (issue #106): status visibility, per-status
 * actions, endpoint mapping, and confirmation copy. No React imports.
 */
import { normalizeStatusKey } from "@/features/failures/list/status";
import type { ApprovalAction } from "./types.js";

/** Approvals route contract; linked from the failures queue header. */
export const APPROVALS_PATH = "/app/approvals";

const AWAITING_DECISION_STATUSES = new Set([
  "patch_ready",
  "awaiting_approval",
  "approved",
  "patched",
]);

const ROLLBACK_STATUSES = new Set(["published", "verified"]);

/** Published/verified rows stay visible so Rollback remains reachable. */
const VISIBLE_STATUSES = new Set([
  ...AWAITING_DECISION_STATUSES,
  ...ROLLBACK_STATUSES,
  "rolled_back",
]);

const AWAITING_ACTIONS: readonly ApprovalAction[] = [
  "approve",
  "send_back",
  "dismiss",
  "reject",
];

const ROLLBACK_ACTIONS: readonly ApprovalAction[] = ["rollback"];

/** Reads the optional `?patch=` selection carried from failure detail. */
export function parseSelectedPatchId(
  search: string | null | undefined,
): string | null {
  if (typeof search !== "string") return null;
  const trimmed = search.trim();
  if (trimmed === "") return null;
  const raw = trimmed.startsWith("?") ? trimmed.slice(1) : trimmed;
  const query = raw.split("#")[0] ?? raw;
  const value = new URLSearchParams(query).get("patch");
  const cleaned = value?.trim() ?? "";
  return cleaned === "" ? null : cleaned;
}

export function isAwaitingDecision(status: string): boolean {
  return AWAITING_DECISION_STATUSES.has(normalizeStatusKey(status));
}

export function isRollbackEligible(status: string): boolean {
  return ROLLBACK_STATUSES.has(normalizeStatusKey(status));
}

export function isApprovalQueueVisible(status: string): boolean {
  return VISIBLE_STATUSES.has(normalizeStatusKey(status));
}

export function availableActionsForStatus(
  status: string,
): readonly ApprovalAction[] {
  const key = normalizeStatusKey(status);
  if (AWAITING_DECISION_STATUSES.has(key)) return AWAITING_ACTIONS;
  if (ROLLBACK_STATUSES.has(key)) return ROLLBACK_ACTIONS;
  return [];
}

export function canonicalActionStatus(action: ApprovalAction): string {
  switch (action) {
    case "approve":
      return "published";
    case "rollback":
      return "rolled_back";
    case "send_back":
      return "sent_back";
    case "dismiss":
      return "dismissed";
    case "reject":
      return "rejected";
  }
}

/** POST endpoint from issue #101 for one patch action. */
export function approvalActionPath(
  action: ApprovalAction,
  patchId: string,
): string {
  const segment =
    action === "send_back" ? "send-back" : action;
  return `/api/patches/${encodeURIComponent(patchId)}/${segment}`;
}

export type ApprovalButtonVariant =
  | "default"
  | "outline"
  | "destructive-outline";

export interface ApprovalActionCopy {
  action: ApprovalAction;
  /** Row button label (distinct from the dialog confirm label). */
  label: string;
  confirmLabel: string;
  pendingLabel: string;
  rowVariant: ApprovalButtonVariant;
  dialogVariant: ApprovalButtonVariant;
  title: string;
  description: string;
}

const ACTION_COPY: Record<ApprovalAction, ApprovalActionCopy> = {
  approve: {
    action: "approve",
    label: "Approve & publish",
    confirmLabel: "Confirm approve & publish",
    pendingLabel: "Publishing…",
    rowVariant: "default",
    dialogVariant: "default",
    title: "Approve and publish this patch?",
    description:
      "Publishing writes the patched workflow to the connected n8n instance and makes it active. Review the diff and replay result before confirming.",
  },
  rollback: {
    action: "rollback",
    label: "Rollback",
    confirmLabel: "Confirm rollback",
    pendingLabel: "Rolling back…",
    rowVariant: "destructive-outline",
    dialogVariant: "destructive-outline",
    title: "Roll back the published patch?",
    description:
      "Rollback restores the workflow snapshot captured before this patch was published. The patch status becomes rolled_back.",
  },
  send_back: {
    action: "send_back",
    label: "Send back",
    confirmLabel: "Confirm send back",
    pendingLabel: "Sending back…",
    rowVariant: "outline",
    dialogVariant: "default",
    title: "Send this patch back for changes?",
    description:
      "The patch leaves the approvals queue and its failure returns for another diagnosis cycle. Nothing is written to n8n.",
  },
  dismiss: {
    action: "dismiss",
    label: "Dismiss",
    confirmLabel: "Confirm dismiss",
    pendingLabel: "Dismissing…",
    rowVariant: "destructive-outline",
    dialogVariant: "destructive-outline",
    title: "Dismiss this patch?",
    description:
      "Dismissing removes the patch from the approvals queue so it is never published. Nothing is written to n8n.",
  },
  reject: {
    action: "reject",
    label: "Reject",
    confirmLabel: "Confirm reject",
    pendingLabel: "Rejecting…",
    rowVariant: "destructive-outline",
    dialogVariant: "destructive-outline",
    title: "Reject this patch?",
    description:
      "Rejecting closes the patch as rejected without publishing it. Nothing is written to n8n.",
  },
};

export function approvalActionCopy(action: ApprovalAction): ApprovalActionCopy {
  return ACTION_COPY[action];
}

/** Row alert title; 409 publish conflicts get a dedicated heading. */
export function approvalFeedbackTitle(
  action: ApprovalAction,
  kind: "conflict" | "error",
): string {
  if (kind === "conflict") return "Publish conflict";
  return `${ACTION_COPY[action].label} failed`;
}
