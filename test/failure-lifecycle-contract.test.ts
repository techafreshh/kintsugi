import { describe, expect, it } from "vitest";
import {
  FAILURE_LIFECYCLE_STATUSES,
  isDismissibleFailureStatus,
  isFailureDismissBlocked,
  normalizeFailureLifecycleStatus,
  type FailureLifecycleStatus,
} from "@kintsugi/shared";
import {
  evaluateTransition,
  FAILURE_STATUSES,
  normalizeStatus,
} from "../apps/server/src/failures/index.js";
import {
  DISMISS_ALREADY_REASON,
  DISMISS_BLOCKED_REASON,
  DISMISS_PREVIEW_REASON,
  DISMISS_UNAVAILABLE_REASON,
  dismissDisabledReason,
  isDismissibleStatus,
} from "../apps/web/features/failures/detail/dismiss-actions.js";

/**
 * Shared failure lifecycle contract (issue #506): canonical persisted statuses,
 * alias normalization, dismiss predicates, and server<->web parity including
 * presentation-only PRD pill tokens that must never enable dismissal.
 */

const EXPECTED_CANONICAL_STATUSES = [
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

const BLOCKED_STATUSES = ["published", "verified", "rolled_back"] as const;

const PILL_TOKENS = [
  "patch_ready",
  "replaying",
  "replay_passed",
  "publishing",
] as const;

const ALIAS_CASES: ReadonlyArray<
  readonly [string, FailureLifecycleStatus]
> = [
  ["received", "received"],
  ["new", "new"],
  ["NEW", "new"],
  ["diagnosing", "diagnosing"],
  ["diagnosed", "diagnosed"],
  ["patching", "patching"],
  ["patched", "patched"],
  ["verifying", "verifying"],
  ["verified", "verified"],
  ["awaiting_approval", "awaiting_approval"],
  ["awaiting-approval", "awaiting_approval"],
  ["Awaiting Approval", "awaiting_approval"],
  ["awaitingApproval", "awaiting_approval"],
  ["awaitingapproval", "awaiting_approval"],
  ["published", "published"],
  ["Published", "published"],
  ["rolled_back", "rolled_back"],
  ["rolled-back", "rolled_back"],
  ["rolledBack", "rolled_back"],
  ["rolledback", "rolled_back"],
  ["promoted", "promoted"],
  ["failed", "failed"],
  ["replay_failed", "replay_failed"],
  ["Replay Failed", "replay_failed"],
  ["replayFailed", "replay_failed"],
  ["replayfailed", "replay_failed"],
  ["REPLAY FAILED", "replay_failed"],
  ["replay-failed", "replay_failed"],
  ["flagged", "flagged"],
  ["rejected", "rejected"],
  ["reverted", "reverted"],
  ["dismissed", "dismissed"],
  ["DISMISSED", "dismissed"],
];

function pillVariants(token: string): string[] {
  return [
    token,
    token.toUpperCase(),
    ` ${token} `,
    token.replace("_", "-"),
    token.replace("_", " "),
  ];
}

describe("shared failure lifecycle contract", () => {
  it("owns the exact canonical persisted statuses used by the server", () => {
    expect(FAILURE_LIFECYCLE_STATUSES).toEqual([
      ...EXPECTED_CANONICAL_STATUSES,
    ]);
    expect(new Set(FAILURE_LIFECYCLE_STATUSES).size).toBe(
      FAILURE_LIFECYCLE_STATUSES.length,
    );
    expect(FAILURE_STATUSES).toEqual([...FAILURE_LIFECYCLE_STATUSES]);
  });

  it("normalizes canonical statuses and server aliases", () => {
    for (const [token, expected] of ALIAS_CASES) {
      expect(normalizeFailureLifecycleStatus(token), token).toBe(expected);
    }
    expect(normalizeFailureLifecycleStatus("replayfailed")).toBe(
      "replay_failed",
    );
    expect(normalizeFailureLifecycleStatus("REPLAYFAILED")).toBe(
      "replay_failed",
    );
  });

  it("rejects non-canonical PRD pill tokens in every spelling", () => {
    for (const token of PILL_TOKENS) {
      for (const variant of pillVariants(token)) {
        expect(
          normalizeFailureLifecycleStatus(variant),
          JSON.stringify(variant),
        ).toBeNull();
      }
    }
    for (const invalid of [
      "",
      "   ",
      "mystery",
      "bogus_status",
      null,
      undefined,
      42,
      {},
      [],
    ]) {
      expect(
        normalizeFailureLifecycleStatus(invalid),
        JSON.stringify(invalid),
      ).toBeNull();
    }
  });

  it("marks only published, verified, and rolled_back as dismiss-blocked", () => {
    for (const status of BLOCKED_STATUSES) {
      for (const variant of [
        status,
        status.toUpperCase(),
        ` ${status} `,
        status.replace("_", "-"),
      ]) {
        expect(isFailureDismissBlocked(variant), variant).toBe(true);
      }
    }
    expect(isFailureDismissBlocked("rolledBack")).toBe(true);
    for (const status of EXPECTED_CANONICAL_STATUSES) {
      if ((BLOCKED_STATUSES as readonly string[]).includes(status)) continue;
      expect(isFailureDismissBlocked(status), status).toBe(false);
    }
    for (const token of PILL_TOKENS) {
      expect(isFailureDismissBlocked(token), token).toBe(false);
    }
    expect(isFailureDismissBlocked("")).toBe(false);
    expect(isFailureDismissBlocked(null)).toBe(false);
    expect(isFailureDismissBlocked(42)).toBe(false);
  });

  it("accepts only canonical non-blocked, non-dismissed statuses for dismiss", () => {
    for (const status of EXPECTED_CANONICAL_STATUSES) {
      const expected =
        status !== "dismissed" &&
        !(BLOCKED_STATUSES as readonly string[]).includes(status);
      expect(isDismissibleFailureStatus(status), status).toBe(expected);
    }
    expect(isDismissibleFailureStatus("replayfailed")).toBe(true);
    expect(isDismissibleFailureStatus("Awaiting-Approval")).toBe(true);
    for (const token of PILL_TOKENS) {
      for (const variant of pillVariants(token)) {
        expect(isDismissibleFailureStatus(variant), variant).toBe(false);
      }
    }
    expect(isDismissibleFailureStatus("")).toBe(false);
    expect(isDismissibleFailureStatus("   ")).toBe(false);
    expect(isDismissibleFailureStatus("mystery")).toBe(false);
    expect(isDismissibleFailureStatus(null)).toBe(false);
  });

  it("keeps server transitions and web dismiss controls aligned across aliases", () => {
    for (const [token, expected] of ALIAS_CASES) {
      expect(normalizeStatus(token), token).toBe(expected);
      expect(isDismissibleStatus(token), token).toBe(
        isDismissibleFailureStatus(token),
      );
      const evaluation = evaluateTransition(token, "dismissed", "api");
      const reason = dismissDisabledReason(token, false);
      if (expected === "dismissed") {
        expect(evaluation, token).toEqual({
          ok: true,
          from: "dismissed",
          to: "dismissed",
          stage: "api",
        });
        expect(isDismissibleFailureStatus(token), token).toBe(false);
        expect(reason, token).toBe(DISMISS_ALREADY_REASON);
        expect(dismissDisabledReason(token, true), token).toBe(
          DISMISS_PREVIEW_REASON,
        );
        continue;
      }
      const blocked = isFailureDismissBlocked(token);
      expect(isDismissibleFailureStatus(token), token).toBe(!blocked);
      if (blocked) {
        expect(evaluation, token).toEqual({
          ok: false,
          code: "invalid_transition",
          from: expected,
          to: "dismissed",
        });
        expect(reason, token).toBe(DISMISS_BLOCKED_REASON);
      } else {
        expect(evaluation, token).toEqual({
          ok: true,
          from: expected,
          to: "dismissed",
          stage: "api",
        });
        expect(evaluateTransition(token, "dismissed"), token).toMatchObject({
          ok: true,
          from: expected,
          to: "dismissed",
        });
        expect(reason, token).toBeNull();
      }
      expect(dismissDisabledReason(token, true), token).toBe(
        DISMISS_PREVIEW_REASON,
      );
    }
  });

  it("rejects spilled PRD pill tokens on both server transitions and web dismiss", () => {
    for (const token of PILL_TOKENS) {
      for (const variant of pillVariants(token)) {
        expect(normalizeStatus(variant), variant).toBeNull();
        expect(isDismissibleStatus(variant), variant).toBe(false);
        expect(dismissDisabledReason(variant, false), variant).toBe(
          DISMISS_UNAVAILABLE_REASON,
        );
        expect(dismissDisabledReason(variant, true), variant).toBe(
          DISMISS_PREVIEW_REASON,
        );
        expect(evaluateTransition(variant, "dismissed", "api"), variant).toEqual({
          ok: false,
          code: "invalid_transition",
          from: variant.trim(),
          to: "dismissed",
        });
        expect(evaluateTransition(variant, "dismissed").ok, variant).toBe(false);
      }
    }
    for (const token of ["", "   ", "mystery", "bogus_status"]) {
      expect(normalizeStatus(token), JSON.stringify(token)).toBeNull();
      expect(isDismissibleStatus(token)).toBe(false);
      expect(dismissDisabledReason(token, false)).toBe(
        DISMISS_UNAVAILABLE_REASON,
      );
      expect(evaluateTransition(token, "dismissed", "api")).toEqual({
        ok: false,
        code: "invalid_transition",
        from: token.trim(),
        to: "dismissed",
      });
    }
  });
});
