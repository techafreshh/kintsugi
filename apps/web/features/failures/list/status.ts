/**
 * Failure status presentation rules for the list screen. Filter pills use the
 * shared PRD §7.8 vocabulary; generic status helpers stay raw for replay and
 * timeline tokens while failure-specific helpers map legacy persisted statuses
 * onto PRD labels and DESIGN.md badge variants. Patch lifecycle presentation is
 * owned by `features/failures/patch-status.ts` (issue #511).
 */
import {
  FAILURE_STATUS_PILLS,
  normalizeFailureStatus,
} from "@kintsugi/shared";
import type { FailureListItem } from "./types.js";

export const FAILURE_FILTER_STATUSES: readonly string[] = [
  ...FAILURE_STATUS_PILLS,
];

export const CANONICAL_FAILURE_STATUSES = FAILURE_FILTER_STATUSES;
export const REPLAY_FAILED_STATUS = "replay_failed";
export const DEFINED_FAILURE_STATUSES = FAILURE_FILTER_STATUSES;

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
  "replaying",
  "verifying",
  "publishing",
]);

const WARNING_STATUSES = new Set([
  "diagnosed",
  "patched",
  "patch_ready",
  "awaiting_approval",
]);

const SUCCESS_STATUSES = new Set([
  "verified",
  "promoted",
  "published",
  "replay_passed",
]);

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

/** Normalizes failure status tokens onto the shared PRD pill vocabulary. */
export function normalizeFailureStatusKey(value: string): string {
  return normalizeFailureStatus(value);
}

/** Raw status token for display; blank values degrade to `unknown`. */
export function statusLabel(status: string): string {
  const trimmed = status.trim();
  return trimmed === "" ? "unknown" : trimmed;
}

/** PRD failure status label for display; blank values degrade to `unknown`. */
export function failureStatusLabel(status: string): string {
  const key = normalizeFailureStatusKey(status);
  return key === "" ? "unknown" : key;
}

/** DESIGN.md semantic badge variant for one status token. */
export function statusBadgeVariant(status: string): StatusBadgeVariant {
  const key = normalizeStatusKey(status);
  if (SUCCESS_STATUSES.has(key)) return "success";
  if (WARNING_STATUSES.has(key)) return "warning";
  if (ERROR_STATUSES.has(key)) return "error";
  if (INFO_STATUSES.has(key)) return "info";
  if (NEUTRAL_STATUSES.has(key)) return "secondary";
  return "outline";
}

/** DESIGN.md semantic badge variant for one failure status. */
export function failureStatusBadgeVariant(status: string): StatusBadgeVariant {
  return statusBadgeVariant(normalizeFailureStatusKey(status));
}

/**
 * All filter-pill statuses: PRD pills first, then any additional unknown
 * status present on the loaded rows so it stays filterable.
 */
export function collectFailureStatuses(
  rows: readonly Pick<FailureListItem, "status">[],
): string[] {
  const statuses = [...FAILURE_FILTER_STATUSES];
  const seen = new Set(statuses);
  for (const row of rows) {
    const key = normalizeFailureStatusKey(row.status);
    if (key !== "" && !seen.has(key)) {
      seen.add(key);
      statuses.push(key);
    }
  }
  return statuses;
}

/** Counts rows per normalized PRD status for pill tooltips/counts. */
export function countFailuresByStatus(
  rows: readonly Pick<FailureListItem, "status">[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const key = normalizeFailureStatusKey(row.status);
    if (key === "") continue;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}
