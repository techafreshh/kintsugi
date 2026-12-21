/**
 * Pure replay queue rules for the failure detail screen (issue #345):
 * strategy choices, patch queueability, in-flight polling predicates, and
 * server error-code copy. No React, fetch, or browser imports.
 */
import { normalizeStatusKey } from "@/features/failures/list/status";
import type { FailureDetailPatch, FailureDetailReplay } from "./types.js";

export type ReplayQueueStrategy = "runner" | "test-run";

export interface ReplayStrategyChoice {
  value: ReplayQueueStrategy;
  label: string;
}

export const REPLAY_STRATEGY_CHOICES: readonly ReplayStrategyChoice[] = [
  { value: "runner", label: "Runner" },
  { value: "test-run", label: "Test run" },
];

export const REPLAY_POLL_INTERVAL_MS = 1000;
export const REPLAY_POLL_MAX_ATTEMPTS = 60;
export const REPLAY_NETWORK_MESSAGE =
  "Could not reach the server. Check your connection and try again.";
export const REPLAY_MALFORMED_MESSAGE =
  "The server returned an unexpected replay response. Try again.";

const IN_FLIGHT_REPLAY_STATUSES = new Set([
  "queued",
  "pending",
  "running",
  "in_progress",
]);

/** Latest planned patch shown on the failure detail screen, or null. */
export function latestPatchForReplay(
  patches: readonly FailureDetailPatch[],
): FailureDetailPatch | null {
  return patches.length === 0 ? null : (patches[patches.length - 1] ?? null);
}

/** Only `patch_ready` patches can be queued by the replay API. */
export function isReplayQueueable(patch: FailureDetailPatch | null): boolean {
  return patch !== null && normalizeStatusKey(patch.status) === "patch_ready";
}

/** Human explanation for a disabled replay control; null when queueable. */
export function replayQueueUnavailableReason(
  patch: FailureDetailPatch | null,
): string | null {
  if (patch === null) {
    return "A replay can be queued once a patch has been planned.";
  }
  if (isReplayQueueable(patch)) return null;
  const status = patch.status.trim() === "" ? "unknown" : patch.status.trim();
  return `Replays can be queued once this patch is patch_ready (currently ${status}).`;
}

export function isReplayInFlight(status: string | null | undefined): boolean {
  if (typeof status !== "string" || status.trim() === "") return false;
  return IN_FLIGHT_REPLAY_STATUSES.has(normalizeStatusKey(status));
}

export function hasInFlightReplay(
  replays: readonly Pick<FailureDetailReplay, "status" | "outcome">[],
): boolean {
  return replays.some(
    (replay) =>
      isReplayInFlight(replay.status) || isReplayInFlight(replay.outcome),
  );
}

export function replayStrategyLabel(strategy: ReplayQueueStrategy): string {
  return strategy === "test-run" ? "Test run" : "Runner";
}

/** Maps replay API status/code failures to readable queue control copy. */
export function replayQueueErrorMessage(
  status: number,
  code?: string | null,
): string {
  const token = typeof code === "string" ? code.trim().toLowerCase() : "";
  if (token === "evaluation_trigger_missing") {
    return "This workflow has no evaluation trigger configured, so test-run replays cannot start.";
  }
  if (token === "approval_required") {
    return "Approval is required before retry replays can run.";
  }
  if (token === "invalid_status") {
    return "Replays can only be queued while the patch is patch_ready.";
  }
  if (
    token === "invalid_strategy" ||
    token === "invalid_request" ||
    status === 400
  ) {
    return "The replay request was invalid. Choose a supported strategy and try again.";
  }
  if (status === 401) {
    return "Your session expired. Sign in again to queue a replay.";
  }
  if (status === 403) {
    return "You do not have permission to queue this replay.";
  }
  if (status === 404) {
    return "This patch no longer exists. Refresh the failure and try again.";
  }
  if (status === 409) {
    return "This patch cannot be replayed in its current state. Refresh and try again.";
  }
  if (status === 503 || token === "enqueue_failed") {
    return "The replay queue is unavailable right now. Try again shortly.";
  }
  return "The server could not queue this replay right now. Try again.";
}
