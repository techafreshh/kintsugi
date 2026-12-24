/**
 * Pure failure dismiss rules for the failure detail screen (issue #501):
 * status availability mirroring the server lifecycle, disabled-state reasons,
 * and dismiss error copy. No React, fetch, or browser imports.
 */
import { normalizeStatusKey } from "@/features/failures/list/status";

/** Server lifecycle statuses that block `-> dismissed` transitions. */
const DISMISS_BLOCKED_STATUSES = new Set([
  "published",
  "verified",
  "rolled_back",
]);

/**
 * Statuses the dismiss API accepts. Mirrors the server canonical lifecycle
 * plus PRD pill/bridge tokens so tolerant callers still get a Dismiss control.
 */
const DISMISSIBLE_STATUSES = new Set([
  "received",
  "new",
  "diagnosing",
  "diagnosed",
  "patching",
  "patched",
  "verifying",
  "awaiting_approval",
  "promoted",
  "failed",
  "replay_failed",
  "flagged",
  "rejected",
  "reverted",
  "patch_ready",
  "replaying",
  "replay_passed",
  "publishing",
]);

export const DISMISS_PREVIEW_REASON =
  "Dismiss is disabled in read-only demo preview.";
export const DISMISS_BLOCKED_REASON =
  "This failure cannot be dismissed once published, verified, or rolled back.";
export const DISMISS_ALREADY_REASON = "This failure is already dismissed.";
export const DISMISS_UNAVAILABLE_REASON =
  "This failure cannot be dismissed in its current status.";
export const DISMISS_NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";
export const DISMISS_MALFORMED_MESSAGE =
  "The server returned an unexpected failure response. Try again.";

/** True when the current status maps to a server-allowed dismiss edge. */
export function isDismissibleStatus(status: string): boolean {
  const key = normalizeStatusKey(status);
  if (key === "" || key === "dismissed") return false;
  if (DISMISS_BLOCKED_STATUSES.has(key)) return false;
  return DISMISSIBLE_STATUSES.has(key);
}

/** Human reason the Dismiss control is disabled; null when enabled. */
export function dismissDisabledReason(
  status: string,
  preview: boolean,
): string | null {
  if (preview) return DISMISS_PREVIEW_REASON;
  const key = normalizeStatusKey(status);
  if (key === "dismissed") return DISMISS_ALREADY_REASON;
  if (DISMISS_BLOCKED_STATUSES.has(key)) return DISMISS_BLOCKED_REASON;
  if (isDismissibleStatus(status)) return null;
  return DISMISS_UNAVAILABLE_REASON;
}

/** Maps dismiss API status/code failures to readable control copy. */
export function dismissErrorMessage(
  status: number,
  code?: string | null,
): string {
  const token = typeof code === "string" ? code.trim().toLowerCase() : "";
  if (token === "demo_read_only") return DISMISS_PREVIEW_REASON;
  if (token === "invalid_request" || status === 400) {
    return "The dismiss request was invalid. Refresh the failure and try again.";
  }
  if (status === 401) {
    return "Your session expired. Sign in again to dismiss this failure.";
  }
  if (status === 403) {
    return "You do not have permission to dismiss this failure.";
  }
  if (status === 404 || token === "not_found") {
    return "This failure no longer exists. Refresh the failures list and try again.";
  }
  if (
    status === 409 ||
    token === "invalid_transition" ||
    token === "stage_not_owner"
  ) {
    return "This failure cannot be dismissed in its current state. Refresh and try again.";
  }
  return "The server could not dismiss this failure right now. Try again.";
}
