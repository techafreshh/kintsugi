/**
 * Failure status presentation rules for the list screen. Mirrors the server's
 * canonical statuses plus `replay_failed` (used by the list contract) and maps
 * each status to a DESIGN.md semantic badge variant.
 */
import type { FailureListItem } from "./types.js";

export const CANONICAL_FAILURE_STATUSES: readonly string[] = [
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
  "flagged",
  "rejected",
  "reverted",
  "dismissed",
];

export const REPLAY_FAILED_STATUS = "replay_failed";

/** Canonical statuses plus the replay failure token shown by the list UI. */
export const DEFINED_FAILURE_STATUSES: readonly string[] = [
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
  REPLAY_FAILED_STATUS,
  "flagged",
  "rejected",
  "reverted",
  "dismissed",
];

export type StatusBadgeVariant =
  | "default"
  | "destructive"
  | "error"
  | "info"
  | "outline"
  | "secondary"
  | "success"
  | "warning";

const INFO_STATUSES = new Set([
  "received",
  "new",
  "diagnosing",
  "patching",
  "verifying",
]);

const WARNING_STATUSES = new Set([
  "diagnosed",
  "patched",
  "awaiting_approval",
]);

const SUCCESS_STATUSES = new Set(["verified", "promoted", "published"]);

const ERROR_STATUSES = new Set([
  "failed",
  "replay_failed",
  "rejected",
  "flagged",
]);

const NEUTRAL_STATUSES = new Set(["rolled_back", "reverted", "dismissed"]);

/** Normalizes status tokens and aliases (`awaiting-approval` → `awaiting_approval`). */
export function normalizeStatusKey(value: string): string {
  const key = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (key === "awaitingapproval" || key === "awaiting_approval") {
    return "awaiting_approval";
  }
  if (key === "rolledback" || key === "rolled_back") return "rolled_back";
  return key;
}

/** Raw status token for display; blank values degrade to `unknown`. */
export function statusLabel(status: string): string {
  const trimmed = status.trim();
  return trimmed === "" ? "unknown" : trimmed;
}

/** DESIGN.md semantic badge variant for one failure status. */
export function statusBadgeVariant(status: string): StatusBadgeVariant {
  const key = normalizeStatusKey(status);
  if (SUCCESS_STATUSES.has(key)) return "success";
  if (WARNING_STATUSES.has(key)) return "warning";
  if (ERROR_STATUSES.has(key)) return "error";
  if (INFO_STATUSES.has(key)) return "info";
  if (NEUTRAL_STATUSES.has(key)) return "secondary";
  return "outline";
}

/**
 * All filter-pill statuses: defined statuses first, then any additional
 * unknown status present on the loaded rows so it stays filterable.
 */
export function collectFailureStatuses(
  rows: readonly Pick<FailureListItem, "status">[],
): string[] {
  const statuses = [...DEFINED_FAILURE_STATUSES];
  const seen = new Set(statuses);
  for (const row of rows) {
    const key = normalizeStatusKey(row.status);
    if (key !== "" && !seen.has(key)) {
      seen.add(key);
      statuses.push(key);
    }
  }
  return statuses;
}

/** Counts rows per normalized status for pill tooltips/counts. */
export function countFailuresByStatus(
  rows: readonly Pick<FailureListItem, "status">[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const key = normalizeStatusKey(row.status);
    if (key === "") continue;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}
