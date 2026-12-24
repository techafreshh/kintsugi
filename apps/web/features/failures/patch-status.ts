/**
 * Patch lifecycle status presentation (issue #511). Patch statuses are not
 * PRD §7.8 failure pills: they keep rejected/dismissed/sent_back distinct and
 * render canonical lowercase snake_case tokens with DESIGN.md semantic badges.
 */
import {
  normalizeStatusKey,
  type StatusBadgeVariant,
} from "@/features/failures/list/status";

const PATCH_STATUS_ALIASES: Readonly<Record<string, string>> = {
  patched: "patch_ready",
  patching: "patch_ready",
  patchready: "patch_ready",
  flagged: "awaiting_approval",
  promoted: "published",
  reverted: "rolled_back",
  sentback: "sent_back",
};

/** Normalizes patch status tokens and aliases (`patched` → `patch_ready`). */
export function normalizePatchStatusKey(value: string): string {
  const key = normalizeStatusKey(value);
  return PATCH_STATUS_ALIASES[key] ?? key;
}

/** Canonical patch lifecycle token for display; blank degrades to `unknown`. */
export function patchStatusLabel(status: string): string {
  const key = normalizePatchStatusKey(status);
  return key === "" ? "unknown" : key;
}

/** DESIGN.md semantic badge variant for one patch lifecycle status. */
export function patchStatusBadgeVariant(status: string): StatusBadgeVariant {
  const key = normalizePatchStatusKey(status);
  if (key === "published" || key === "verified") return "success";
  if (key === "patch_ready" || key === "awaiting_approval") return "warning";
  if (key === "approved" || key === "publishing") return "info";
  if (
    key === "rolled_back" ||
    key === "sent_back" ||
    key === "dismissed" ||
    key === "rejected"
  ) {
    return "secondary";
  }
  return "outline";
}
