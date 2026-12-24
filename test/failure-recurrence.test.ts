import { describe, expect, it } from "vitest";
import {
  computeFailureFingerprint,
  type RecurrenceCandidate,
  type RecurrenceFailure,
} from "../apps/server/src/failures/index.js";
import {
  decideRecurrence,
  fingerprintForFailure,
  isTerminalPatchStatus,
} from "../apps/server/src/failures/recurrence.js";

/**
 * Pure recurrence decision contract (issue #413): canonical fingerprint reuse,
 * earlier-only same-fingerprint matching, prior/original selection, patch
 * target priority, and the advisory rollback proposal shape.
 */

const NOW = "2026-05-01T12:00:00.000Z";

function failure(
  overrides: Partial<RecurrenceFailure> = {},
): RecurrenceFailure {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    status: "patched",
    workflowId: "wf-accept-001",
    latestDiagnosisClass: "rate_limit",
    payload: { lastNodeExecuted: "HTTP Request" },
    errorMessage: "429 Too Many Requests",
    timeline: [
      {
        name: "HTTP Request",
        type: "n8n-nodes-base.httpRequest",
        status: "error",
        items_in: 1,
        items_out: 0,
        error_message: "429 Too Many Requests",
      },
    ],
    createdAt: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

function candidate(
  overrides: Partial<RecurrenceCandidate> = {},
): RecurrenceCandidate {
  return { ...failure(overrides), patches: overrides.patches ?? [] };
}

describe("fingerprintForFailure", () => {
  it("reuses the canonical fingerprint inputs and normalization", () => {
    const item = failure();
    const expected = computeFailureFingerprint({
      workflowId: "wf-accept-001",
      lastNode: "HTTP Request",
      errorClass: "rate_limit",
    });
    expect(fingerprintForFailure(item)).toBe(expected);

    const spelled = failure({ latestDiagnosisClass: "Rate-Limit" });
    expect(fingerprintForFailure(spelled)).toBe(expected);

    const differentNode = failure({
      timeline: [
        {
          name: "Set Values",
          type: "n8n-nodes-base.set",
          status: "error",
          items_in: 1,
          items_out: 0,
          error_message: "429",
        },
      ],
    });
    expect(fingerprintForFailure(differentNode)).not.toBe(expected);
  });
});

describe("decideRecurrence", () => {
  it("returns an unlinked decision when no earlier failure matches", () => {
    const current = failure({
      id: "00000000-0000-4000-8000-000000000003",
      createdAt: "2026-05-01T11:00:00.000Z",
    });
    const later = candidate({
      id: "00000000-0000-4000-8000-000000000004",
      createdAt: "2026-05-01T13:00:00.000Z",
    });
    const different = candidate({
      id: "00000000-0000-4000-8000-000000000005",
      workflowId: "wf-other",
      createdAt: "2026-05-01T09:00:00.000Z",
    });
    const decision = decideRecurrence({
      current,
      candidates: [current, later, different],
      now: NOW,
    });
    expect(decision).toEqual({
      fingerprint: fingerprintForFailure(current),
      priorFailureId: null,
      originalFailureId: null,
      linkedFailureIds: [],
      priorFailureStatus: null,
      rollbackProposal: null,
    });
  });

  it("links the most recent earlier failure and exposes the original and full set", () => {
    const first = candidate({
      id: "00000000-0000-4000-8000-000000000001",
      status: "verified",
      createdAt: "2026-05-01T08:00:00.000Z",
      patches: [
        {
          id: "patch-first",
          failureId: "00000000-0000-4000-8000-000000000001",
          status: "verified",
          createdAt: "2026-05-01T08:30:00.000Z",
        },
      ],
    });
    const second = candidate({
      id: "00000000-0000-4000-8000-000000000002",
      status: "patched",
      createdAt: "2026-05-01T09:00:00.000Z",
      patches: [
        {
          id: "patch-second",
          failureId: "00000000-0000-4000-8000-000000000002",
          status: "patch_ready",
          createdAt: "2026-05-01T09:30:00.000Z",
        },
      ],
    });
    const current = failure({
      id: "00000000-0000-4000-8000-000000000003",
      status: "new",
      createdAt: "2026-05-01T11:00:00.000Z",
    });
    const decision = decideRecurrence({
      current,
      candidates: [first, second],
      now: NOW,
    });
    expect(decision.priorFailureId).toBe(second.id);
    expect(decision.originalFailureId).toBe(first.id);
    expect(decision.linkedFailureIds).toEqual([second.id, first.id]);
    expect(decision.priorFailureStatus).toBe("patched");
    expect(decision.rollbackProposal).toEqual({
      status: "proposed",
      action: "rollback",
      reason: "recurrence",
      failure_id: current.id,
      prior_failure_id: second.id,
      original_failure_id: first.id,
      linked_failure_ids: [second.id, first.id],
      target_failure_id: first.id,
      prior_failure_status: "patched",
      patch_id: "patch-first",
      target_patch_id: "patch-first",
      prior_patch_id: "patch-first",
      prior_patch_status: "verified",
      fingerprint: fingerprintForFailure(current),
      rollback_endpoint: "/api/patches/patch-first/rollback",
      proposed_at: NOW,
      created_at: NOW,
      requires_approval: true,
      message:
        "Recurring failure matches prior failure 00000000-0000-4000-8000-000000000002; rollback of patch patch-first is proposed for approval.",
    });
  });

  it("prefers published/verified, then awaiting approval, then patch_ready/patched, then newest", () => {
    const statusesToPatches = [
      ["other", "patch-other", "2026-05-01T07:00:00.000Z"],
      ["patch_ready", "patch-ready", "2026-05-01T08:00:00.000Z"],
      ["awaiting_approval", "patch-awaiting", "2026-05-01T08:30:00.000Z"],
      ["verified", "patch-verified-old", "2026-05-01T06:00:00.000Z"],
      ["published", "patch-published-new", "2026-05-01T09:00:00.000Z"],
    ] as const;
    const candidates = statusesToPatches.map(([status, patchId, patchTime], index) =>
      candidate({
        id: `00000000-0000-4000-8000-00000000000${index + 1}`,
        createdAt: `2026-05-01T0${index}:00:00.000Z`,
        patches: [
          {
            id: patchId,
            failureId: `00000000-0000-4000-8000-00000000000${index + 1}`,
            status,
            createdAt: patchTime,
          },
        ],
      }),
    );
    const current = failure({
      id: "00000000-0000-4000-8000-000000000099",
      createdAt: "2026-05-01T11:00:00.000Z",
    });
    const decision = decideRecurrence({ current, candidates, now: NOW });
    // Both published and verified share the top priority; newest wins.
    expect(decision.rollbackProposal?.patch_id).toBe("patch-published-new");
    expect(decision.rollbackProposal?.prior_patch_status).toBe("published");

    const withoutPublished = candidates.filter(
      (entry) => entry.patches?.[0]?.status !== "published",
    );
    const awaitingOrVerified = decideRecurrence({
      current,
      candidates: withoutPublished,
      now: NOW,
    });
    expect(awaitingOrVerified.rollbackProposal?.patch_id).toBe(
      "patch-verified-old",
    );

    const withoutTopTiers = withoutPublished.filter(
      (entry) => entry.patches?.[0]?.status !== "verified",
    );
    const waiting = decideRecurrence({
      current,
      candidates: withoutTopTiers,
      now: NOW,
    });
    expect(waiting.rollbackProposal?.patch_id).toBe("patch-awaiting");
  });

  it("still records a proposal with null patch fields when no prior patch exists", () => {
    const prior = candidate({
      id: "00000000-0000-4000-8000-000000000010",
      status: "diagnosed",
      createdAt: "2026-05-01T08:00:00.000Z",
      patches: [],
    });
    const current = failure({
      id: "00000000-0000-4000-8000-000000000011",
      createdAt: "2026-05-01T11:00:00.000Z",
    });
    const decision = decideRecurrence({
      current,
      candidates: [prior],
      now: NOW,
    });
    expect(decision.priorFailureId).toBe(prior.id);
    expect(decision.rollbackProposal).toMatchObject({
      status: "proposed",
      action: "rollback",
      requires_approval: true,
      patch_id: null,
      target_patch_id: null,
      prior_patch_id: null,
      prior_patch_status: null,
      target_failure_id: prior.id,
      rollback_endpoint: null,
    });
  });

  it.each(["rejected", "dismissed", "rolled_back", "sent_back"])(
    "excludes a terminal %s prior patch from rollback targeting",
    (status) => {
      const prior = candidate({
        id: "00000000-0000-4000-8000-000000000030",
        status: "patched",
        createdAt: "2026-05-01T08:00:00.000Z",
        patches: [
          {
            id: "patch-terminal",
            failureId: "00000000-0000-4000-8000-000000000030",
            status,
            createdAt: "2026-05-01T08:30:00.000Z",
          },
        ],
      });
      const current = failure({
        id: "00000000-0000-4000-8000-000000000031",
        createdAt: "2026-05-01T11:00:00.000Z",
      });
      const decision = decideRecurrence({
        current,
        candidates: [prior],
        now: NOW,
      });
      expect(decision.priorFailureId).toBe(prior.id);
      expect(decision.originalFailureId).toBe(prior.id);
      expect(decision.linkedFailureIds).toEqual([prior.id]);
      expect(decision.rollbackProposal).toEqual({
        status: "proposed",
        action: "rollback",
        reason: "recurrence",
        failure_id: current.id,
        prior_failure_id: prior.id,
        original_failure_id: prior.id,
        linked_failure_ids: [prior.id],
        target_failure_id: prior.id,
        prior_failure_status: "patched",
        patch_id: null,
        target_patch_id: null,
        prior_patch_id: null,
        prior_patch_status: null,
        fingerprint: fingerprintForFailure(current),
        rollback_endpoint: null,
        proposed_at: NOW,
        created_at: NOW,
        requires_approval: true,
        message: `Recurring failure matches prior failure ${prior.id}; no prior patch is available for rollback.`,
      });
    },
  );

  it.each(["rolled_back", "sent_back"])(
    "selects an older active patch when the newest prior patch is %s",
    (terminalStatus) => {
      const older = candidate({
        id: "00000000-0000-4000-8000-000000000040",
        createdAt: "2026-05-01T08:00:00.000Z",
        patches: [
          {
            id: "patch-active",
            failureId: "00000000-0000-4000-8000-000000000040",
            status: "awaiting_approval",
            createdAt: "2026-05-01T09:00:00.000Z",
          },
        ],
      });
      const newer = candidate({
        id: "00000000-0000-4000-8000-000000000041",
        createdAt: "2026-05-01T09:00:00.000Z",
        patches: [
          {
            id: "patch-terminal",
            failureId: "00000000-0000-4000-8000-000000000041",
            status: terminalStatus,
            createdAt: "2026-05-01T09:30:00.000Z",
          },
        ],
      });
      const current = failure({
        id: "00000000-0000-4000-8000-000000000042",
        createdAt: "2026-05-01T11:00:00.000Z",
      });
      const decision = decideRecurrence({
        current,
        candidates: [older, newer],
        now: NOW,
      });
      expect(decision.priorFailureId).toBe(newer.id);
      expect(decision.originalFailureId).toBe(older.id);
      expect(decision.rollbackProposal).toMatchObject({
        prior_failure_id: newer.id,
        target_failure_id: older.id,
        patch_id: "patch-active",
        target_patch_id: "patch-active",
        prior_patch_id: "patch-active",
        prior_patch_status: "awaiting_approval",
        rollback_endpoint: "/api/patches/patch-active/rollback",
      });
    },
  );

  it("normalizes patch status spelling for terminal and priority rules", () => {
    for (const variant of [
      "Rejected",
      " DISMISSED ",
      "rolled-back",
      "Rolled Back",
      "SENT_BACK",
      "Sent Back",
      "sent-back",
    ]) {
      expect(isTerminalPatchStatus(variant), variant).toBe(true);
      const prior = candidate({
        id: "00000000-0000-4000-8000-000000000050",
        createdAt: "2026-05-01T08:00:00.000Z",
        patches: [
          {
            id: "patch-variant",
            failureId: "00000000-0000-4000-8000-000000000050",
            status: variant,
            createdAt: "2026-05-01T08:30:00.000Z",
          },
        ],
      });
      const current = failure({
        id: "00000000-0000-4000-8000-000000000051",
        createdAt: "2026-05-01T11:00:00.000Z",
      });
      expect(
        decideRecurrence({ current, candidates: [prior], now: NOW })
          .rollbackProposal?.patch_id,
        variant,
      ).toBeNull();
    }

    expect(isTerminalPatchStatus("sent_back")).toBe(true);
    expect(isTerminalPatchStatus("Published")).toBe(false);
    const prior = candidate({
      id: "00000000-0000-4000-8000-000000000060",
      createdAt: "2026-05-01T08:00:00.000Z",
      patches: [
        {
          id: "patch-hyphen",
          failureId: "00000000-0000-4000-8000-000000000060",
          status: "PATCH-READY",
          createdAt: "2026-05-01T08:30:00.000Z",
        },
        {
          id: "patch-other",
          failureId: "00000000-0000-4000-8000-000000000060",
          status: "other",
          createdAt: "2026-05-01T09:00:00.000Z",
        },
      ],
    });
    const current = failure({
      id: "00000000-0000-4000-8000-000000000061",
      createdAt: "2026-05-01T11:00:00.000Z",
    });
    expect(
      decideRecurrence({ current, candidates: [prior], now: NOW })
        .rollbackProposal?.patch_id,
    ).toBe("patch-hyphen");
  });

  it("returns the same deterministic proposal timestamps for a fixed now", () => {
    const prior = candidate({
      id: "00000000-0000-4000-8000-000000000020",
      createdAt: "2026-05-01T08:00:00.000Z",
    });
    const current = failure({
      id: "00000000-0000-4000-8000-000000000021",
      createdAt: "2026-05-01T11:00:00.000Z",
    });
    const date = new Date(NOW);
    const first = decideRecurrence({ current, candidates: [prior], now: date });
    const second = decideRecurrence({ current, candidates: [prior], now: NOW });
    expect(first).toEqual(second);
    expect(first.rollbackProposal?.proposed_at).toBe(NOW);
  });
});
