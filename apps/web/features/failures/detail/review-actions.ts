/**
 * Pure failure-detail review link rule (issue #417): enables the
 * "Review in approvals" link when the latest patch (or patch-less failure) is
 * in an approval-reviewable status, carrying the patch id for queue selection.
 */
import { normalizeStatusKey } from "@/features/failures/list/status";
import { approvalsPath } from "@/features/failures/detail/paths";
import type { FailureDetail } from "./types.js";

/** Approval queue visible statuses; hidden/terminal statuses stay disabled. */
const REVIEWABLE_STATUSES = new Set([
  "patch_ready",
  "awaiting_approval",
  "approved",
  "patched",
  "published",
  "verified",
  "rolled_back",
]);

export type ApprovalReviewLink =
  | { available: true; href: string; reason: null }
  | { available: false; href: string; reason: string };

export const REVIEW_LINK_NO_PATCH_REASON =
  "Action is available once a patch is ready for review.";

export function isApprovalReviewableStatus(status: string): boolean {
  return REVIEWABLE_STATUSES.has(normalizeStatusKey(status));
}

export function approvalReviewLink(detail: FailureDetail): ApprovalReviewLink {
  const latestPatch =
    detail.patches.length > 0 ? detail.patches[detail.patches.length - 1] : null;
  if (latestPatch !== null) {
    const href = approvalsPath(latestPatch.id);
    if (isApprovalReviewableStatus(latestPatch.status)) {
      return { available: true, href, reason: null };
    }
    const status =
      latestPatch.status.trim() === "" ? "unknown" : latestPatch.status.trim();
    return {
      available: false,
      href,
      reason: `Action is available once this patch is ready for review (currently ${status}).`,
    };
  }
  if (isApprovalReviewableStatus(detail.status)) {
    return { available: true, href: approvalsPath(null), reason: null };
  }
  return {
    available: false,
    href: approvalsPath(null),
    reason: REVIEW_LINK_NO_PATCH_REASON,
  };
}
