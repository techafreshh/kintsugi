/**
 * Failure lifecycle state machine (issue #93): canonical statuses, alias
 * normalization, edge ownership by pipeline stage, and guarded transition
 * evaluation. Pure domain rules: no I/O, HTTP, or database imports.
 *
 * `replay_failed` is a terminal error status like `failed`: it has no incoming
 * pipeline edges and is dismissable through the `api` stage.
 */
import { normalizeFailureStatus } from "@kintsugi/shared";
import type { FailureStage, FailureStatus } from "./types.js";

export const FAILURE_STATUSES: readonly FailureStatus[] = [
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
];

const STATUS_SET = new Set<string>(FAILURE_STATUSES);

const STAGES: readonly FailureStage[] = [
  "capture",
  "diagnosis",
  "patch",
  "verify",
  "promotion",
  "approval",
  "revert",
  "pipeline",
  "api",
];

const STAGE_SET = new Set<string>(STAGES);

const EXPLICIT_OWNERS: Readonly<Record<string, FailureStage>> = {
  "received->new": "capture",
  "received->diagnosing": "capture",
  "new->diagnosing": "capture",
  "diagnosing->diagnosed": "diagnosis",
  "diagnosing->failed": "diagnosis",
  "diagnosed->patching": "patch",
  "patching->patched": "patch",
  "patched->verifying": "verify",
  "verifying->verified": "verify",
  "verifying->failed": "verify",
  "verified->awaiting_approval": "promotion",
  "verified->promoted": "promotion",
  "awaiting_approval->promoted": "approval",
  "awaiting_approval->rejected": "approval",
  "patched->published": "approval",
  "awaiting_approval->published": "approval",
  "verified->published": "approval",
  "published->verified": "verify",
  "published->rolled_back": "revert",
  "verified->rolled_back": "revert",
  "promoted->reverted": "revert",
};

const DISMISS_BLOCKED = new Set<FailureStatus>([
  "published",
  "verified",
  "rolled_back",
]);

const ACTIVE_FAILURE_STATUSES = new Set<FailureStatus>([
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
]);

/** Normalizes status aliases (`awaiting-approval`, camelCase) to canonical names. */
export function normalizeStatus(value: unknown): FailureStatus | null {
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
  return STATUS_SET.has(key) ? (key as FailureStatus) : null;
}

const PERSISTED_STATUS_GROUPS: Readonly<
  Record<string, readonly FailureStatus[]>
> = {
  new: ["new", "received"],
  diagnosing: ["diagnosing"],
  diagnosed: ["diagnosed"],
  patch_ready: ["patched", "patching"],
  replaying: ["verifying"],
  replay_failed: ["replay_failed", "failed"],
  awaiting_approval: ["awaiting_approval", "flagged"],
  published: ["published", "promoted"],
  verified: ["verified"],
  rolled_back: ["rolled_back", "reverted"],
  dismissed: ["dismissed", "rejected"],
};

/**
 * Maps a list query status token (PRD pill vocabulary or legacy alias) onto
 * every persisted failure status it represents. PRD pills match their full
 * persisted group; raw persisted tokens that differ from the pill keep their
 * exact-match legacy behavior. Returns null when no persisted status exists.
 */
export function normalizeListStatusFilter(
  value: unknown,
): FailureStatus[] | null {
  if (typeof value !== "string") return null;
  const pill = normalizeFailureStatus(value);
  if (pill === "") return null;
  const group = PERSISTED_STATUS_GROUPS[pill];
  if (group === undefined) return null;
  const direct = normalizeStatus(value);
  if (direct !== null && direct !== pill) return [direct];
  return [...group];
}

/** Normalizes stage names; the API/user dismissal owner accepts `user` too. */
export function normalizeStage(value: unknown): FailureStage | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "user" || key === "api_user" || key === "api/user") return "api";
  return STAGE_SET.has(key) ? (key as FailureStage) : null;
}

function edgeKey(from: FailureStatus, to: FailureStatus): string {
  return `${from}->${to}`;
}

function ownerOf(from: FailureStatus, to: FailureStatus): FailureStage | null {
  if (to === "dismissed") {
    return DISMISS_BLOCKED.has(from) ? null : "api";
  }
  const explicit = EXPLICIT_OWNERS[edgeKey(from, to)];
  if (explicit !== undefined) return explicit;
  if (to === "failed" && ACTIVE_FAILURE_STATUSES.has(from)) return "pipeline";
  return null;
}

export type TransitionEvaluation =
  | { ok: true; from: FailureStatus; to: FailureStatus; stage: FailureStage }
  | {
      ok: false;
      code: "invalid_transition" | "stage_not_owner";
      from: string;
      to: string;
    };

/**
 * Evaluates a status transition against the ownership table. Missing edges
 * and wrong-stage requests both fail with a conflict code for HTTP 409.
 */
export function evaluateTransition(
  fromInput: unknown,
  toInput: unknown,
  requestedStage?: unknown,
): TransitionEvaluation {
  const fromRaw = typeof fromInput === "string" ? fromInput.trim() : String(fromInput ?? "");
  const toRaw = typeof toInput === "string" ? toInput.trim() : String(toInput ?? "");
  const from = normalizeStatus(fromRaw);
  const to = normalizeStatus(toRaw);
  if (from === null || to === null) {
    return { ok: false, code: "invalid_transition", from: fromRaw, to: toRaw };
  }
  const owner = ownerOf(from, to);
  if (owner === null) {
    return { ok: false, code: "invalid_transition", from, to };
  }
  const hasStage =
    requestedStage !== undefined &&
    requestedStage !== null &&
    !(typeof requestedStage === "string" && requestedStage.trim() === "");
  if (hasStage) {
    const requested = normalizeStage(requestedStage);
    if (requested !== owner) {
      return { ok: false, code: "stage_not_owner", from, to };
    }
  }
  return { ok: true, from, to, stage: owner };
}

/** Boolean convenience wrapper over `evaluateTransition`. */
export function canTransition(
  from: unknown,
  to: unknown,
  stage?: unknown,
): boolean {
  return evaluateTransition(from, to, stage).ok;
}
