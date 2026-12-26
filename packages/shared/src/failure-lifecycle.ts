/**
 * Canonical persisted failure lifecycle contract shared by the server failure
 * state machine and the web failure detail dismiss controls (issue #506).
 * Presentation PRD pills (`patch_ready`, `replaying`, `replay_passed`,
 * `publishing`) are not persisted lifecycle statuses and normalize to null.
 * Pure rules: no Node, framework, or I/O imports.
 */

export const FAILURE_LIFECYCLE_STATUSES = [
  "received",
  "new",
  "diagnosing",
  "diagnosed",
  "patching",
  "patched",
  "verifying",
  "verified",
  "awaiting_approval",
  "published",
  "rolled_back",
  "promoted",
  "failed",
  "replay_failed",
  "flagged",
  "rejected",
  "reverted",
  "dismissed",
] as const;

export type FailureLifecycleStatus =
  (typeof FAILURE_LIFECYCLE_STATUSES)[number];

const STATUS_SET = new Set<string>(FAILURE_LIFECYCLE_STATUSES);

const DISMISS_BLOCKED_STATUSES = new Set<FailureLifecycleStatus>([
  "published",
  "verified",
  "rolled_back",
]);

/** Normalizes persisted lifecycle aliases (`awaiting-approval`, camelCase,
 * collapsed `replayfailed`) to canonical names; unknown or presentation pill
 * tokens return null. */
export function normalizeFailureLifecycleStatus(
  value: unknown,
): FailureLifecycleStatus | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const key = trimmed.toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "awaitingapproval" || key === "awaiting_approval") {
    return "awaiting_approval";
  }
  if (key === "rolledback" || key === "rolled_back") return "rolled_back";
  if (key === "replayfailed" || key === "replay_failed") {
    return "replay_failed";
  }
  if (key === "published") return "published";
  return STATUS_SET.has(key) ? (key as FailureLifecycleStatus) : null;
}

/** True only for canonical statuses whose `-> dismissed` edge is blocked. */
export function isFailureDismissBlocked(value: unknown): boolean {
  const status = normalizeFailureLifecycleStatus(value);
  return status !== null && DISMISS_BLOCKED_STATUSES.has(status);
}

/** True only for canonical statuses the dismiss API accepts: not blocked and
 * not already dismissed. */
export function isDismissibleFailureStatus(value: unknown): boolean {
  const status = normalizeFailureLifecycleStatus(value);
  return (
    status !== null &&
    status !== "dismissed" &&
    !DISMISS_BLOCKED_STATUSES.has(status)
  );
}
