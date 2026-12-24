import { describe, expect, it } from "vitest";
import {
  APPROVALS_PATH,
  APPROVAL_OWNER_ONLY_REASON,
  approvalActionCopy,
  approvalActionDisabledReason,
  approvalActionPath,
  approvalFeedbackTitle,
  approvalReplayPassed,
  availableActionsForStatus,
  canonicalActionStatus,
  isApprovalQueueVisible,
  isAwaitingDecision,
  isRollbackEligible,
} from "../apps/web/features/approvals/actions.js";
import {
  fetchApprovals,
  performApprovalAction,
} from "../apps/web/features/approvals/client.js";
import {
  approvalDiffCountLabel,
  approvalDiffCounts,
  approvalOpCountLabel,
  approvalReplaySummary,
  approvalTargetLabels,
  normalizePatchStatusKey,
  opSummaryLabel,
  outcomeBadgeVariant,
  patchStatusBadgeVariant,
  patchStatusLabel,
  riskBadgeVariant,
  statusBadgeVariant,
} from "../apps/web/features/approvals/format.js";
import {
  apiMessageFrom,
  parseApprovalItem,
  parseApprovalMutationPayload,
  parseApprovalsPayload,
} from "../apps/web/features/approvals/parse.js";
import {
  applyApprovalFailure,
  applyApprovalSuccess,
  clearApprovalFeedback,
  setApprovalFeedback,
  visibleApprovalQueue,
} from "../apps/web/features/approvals/queue.js";
import type {
  ApprovalQueueItem,
  ApprovalRowFeedback,
} from "../apps/web/features/approvals/types.js";

/**
 * Contract + behavior tests for issue #106 approvals domain layer: payload
 * parsing, action/status rules, queue reducers, format helpers, and transport.
 */

const PATCH_ID = "patch-1";
const APPROVAL_ID = "approval-1";
const FAILURE_ID = "f47ac10b-58cc-4372-a567-0e02b2c3d479";

function item(overrides: Partial<ApprovalQueueItem> = {}): ApprovalQueueItem {
  return {
    id: PATCH_ID,
    approvalId: APPROVAL_ID,
    failureId: FAILURE_ID,
    status: "awaiting_approval",
    failureStatus: "patched",
    riskLevel: "low",
    workflowId: "wf-1",
    instanceId: "inst-1",
    createdAt: "2026-03-05T10:00:00.000Z",
    updatedAt: "2026-03-05T10:01:00.000Z",
    publishedAt: null,
    rolledBackAt: null,
    diff: {
      added: ["Extra Node"],
      removed: [],
      changed: [],
    },
    ops: [],
    changedNodes: [],
    replayOutcome: "passed",
    replayStatus: "passed",
    diagnosis: null,
    replay: null,
    ...overrides,
  };
}

function serverItem(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ok: true,
    id: APPROVAL_ID,
    approval_id: APPROVAL_ID,
    patch_id: PATCH_ID,
    failure_id: FAILURE_ID,
    status: "awaiting_approval",
    failure_status: "patched",
    risk_level: "Low",
    workflow_id: "wf-1",
    instance_id: "inst-1",
    diff: {
      added: [{ name: "Extra Node" }],
      removed: ["Old Node"],
      changed: [
        {
          name: "HTTP Request",
          leafPath: "nodes.HTTP Request.parameters.url",
          before: "http://old.example",
          after: "http://new.example",
        },
      ],
    },
    ops: [
      {
        op: "set_retry",
        nodeId: "HTTP Request",
        retries: 3,
        retryOnFail: true,
      },
    ],
    changed_nodes: ["HTTP Request", { name: "Extra Node" }],
    replay: { id: "replay-1", status: "passed", outcome: "passed" },
    replay_outcome: "passed",
    replay_status: "passed",
    created_at: "2026-03-05T10:00:00.000Z",
    updated_at: "2026-03-05T10:01:00.000Z",
    published_at: null,
    rolled_back_at: null,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("approval payload parsing", () => {
  it("normalizes snake_case server fields into a queue item", () => {
    const parsed = parseApprovalItem(serverItem());
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({
      id: PATCH_ID,
      approvalId: APPROVAL_ID,
      failureId: FAILURE_ID,
      status: "awaiting_approval",
      failureStatus: "patched",
      riskLevel: "low",
      workflowId: "wf-1",
      instanceId: "inst-1",
      replayOutcome: "passed",
      replayStatus: "passed",
      createdAt: "2026-03-05T10:00:00.000Z",
      updatedAt: "2026-03-05T10:01:00.000Z",
      publishedAt: null,
      rolledBackAt: null,
    });
    expect(parsed?.diff.added).toEqual(["Extra Node"]);
    expect(parsed?.diff.removed).toEqual(["Old Node"]);
    expect(parsed?.diff.changed).toEqual([
      {
        node: "HTTP Request",
        path: "nodes.HTTP Request.parameters.url",
        before: "http://old.example",
        after: "http://new.example",
      },
    ]);
    expect(parsed?.ops).toEqual([
      {
        op: "set_retry",
        nodeId: "HTTP Request",
        path: null,
        mode: null,
        value: undefined,
        retries: 3,
        retryOnFail: true,
      },
    ]);
    expect(parsed?.changedNodes).toEqual(["HTTP Request", "Extra Node"]);
  });

  it("accepts camelCase aliases and nested patch payloads", () => {
    const parsed = parseApprovalItem({
      patchId: "patch-camel",
      approvalId: "approval-camel",
      failureId: "failure-camel",
      status: "patch_ready",
      riskLevel: "High",
      workflowId: "wf-camel",
      instanceId: "inst-camel",
      createdAt: "2026-03-05T10:00:00.000Z",
      publishedAt: "2026-03-05T11:00:00.000Z",
      diff: { added: [], removed: [], changed: [] },
      patch: {
        diff: {
          added: ["New"],
          removed: [],
          changed: [],
        },
        ops: [{ op: "set_parameter", node_id: "HTTP", path: "url", value: 2 }],
      },
      latestReplay: { id: "r1", status: "queued", outcome: null },
    });
    expect(parsed).toMatchObject({
      id: "patch-camel",
      approvalId: "approval-camel",
      failureId: "failure-camel",
      status: "patch_ready",
      riskLevel: "high",
      workflowId: "wf-camel",
      instanceId: "inst-camel",
      replayOutcome: "queued",
      replayStatus: "queued",
    });
    expect(parsed?.diff.added).toEqual(["New"]);
    expect(parsed?.ops[0]).toMatchObject({
      op: "set_parameter",
      nodeId: "HTTP",
      path: "url",
      value: 2,
    });
  });

  it("parses approvals, queue fallback, and raw array payloads", () => {
    const first = serverItem();
    const second = serverItem({
      id: "approval-2",
      approval_id: "approval-2",
      patch_id: "patch-2",
      status: "published",
    });
    expect(parseApprovalsPayload({ ok: true, approvals: [first] })).toHaveLength(1);
    expect(
      parseApprovalsPayload({ ok: true, queue: [second] })?.[0]?.status,
    ).toBe("published");
    expect(parseApprovalsPayload([first, second])).toHaveLength(2);
    expect(parseApprovalsPayload({ ok: true, approvals: [] })).toEqual([]);
    expect(parseApprovalsPayload(null)).toBeNull();
    expect(parseApprovalsPayload("nope")).toBeNull();
    expect(parseApprovalsPayload({ ok: true })).toBeNull();
    expect(parseApprovalMutationPayload(serverItem())?.id).toBe(PATCH_ID);
  });

  it("drops malformed entries and never throws on garbage payloads", () => {
    expect(parseApprovalItem(null)).toBeNull();
    expect(parseApprovalItem([])).toBeNull();
    expect(parseApprovalItem("nope")).toBeNull();
    expect(parseApprovalItem({ status: "awaiting_approval" })).toBeNull();
    expect(parseApprovalItem({ id: "   " })).toBeNull();
    expect(
      parseApprovalsPayload({
        approvals: [null, 4, "bad", {}, serverItem()],
      }),
    ).toHaveLength(1);
    const garbage = parseApprovalItem({
      patch_id: " patch-garbage ",
      patch: "not-a-record",
      diff: "bad",
      ops: "bad",
      replay: 42,
      changed_nodes: "bad",
      risk: 9,
      replay_outcome: " ",
    });
    expect(garbage).toMatchObject({
      id: "patch-garbage",
      approvalId: null,
      status: "unknown",
      riskLevel: null,
      replayOutcome: null,
      replayStatus: null,
    });
    expect(garbage?.diff).toEqual({ added: [], removed: [], changed: [] });
    expect(garbage?.ops).toEqual([]);
    expect(garbage?.changedNodes).toEqual([]);
    expect(apiMessageFrom({ message: "  conflict  " })).toBe("conflict");
    expect(apiMessageFrom({ message: "   " })).toBeNull();
    expect(apiMessageFrom(null)).toBeNull();
  });
});

describe("approval status and action rules", () => {
  it("classifies awaiting, rollbackable, visible, and hidden statuses", () => {
    for (const status of [
      "patch_ready",
      "awaiting_approval",
      "Awaiting-Approval",
      "approved",
      "patched",
    ]) {
      expect(isAwaitingDecision(status), status).toBe(true);
      expect(isApprovalQueueVisible(status), status).toBe(true);
    }
    expect(isRollbackEligible("published")).toBe(true);
    expect(isRollbackEligible("verified")).toBe(true);
    expect(isRollbackEligible("awaiting_approval")).toBe(false);
    expect(isApprovalQueueVisible("published")).toBe(true);
    expect(isApprovalQueueVisible("verified")).toBe(true);
    expect(isApprovalQueueVisible("rolled_back")).toBe(true);
    expect(isApprovalQueueVisible("sent_back")).toBe(false);
    expect(isApprovalQueueVisible("rejected")).toBe(false);
    expect(isApprovalQueueVisible("dismissed")).toBe(false);
    expect(isApprovalQueueVisible("mystery")).toBe(false);
  });

  it("maps statuses to available actions", () => {
    for (const status of ["patch_ready", "awaiting_approval", "approved", "patched"]) {
      expect(availableActionsForStatus(status)).toEqual([
        "approve",
        "send_back",
        "dismiss",
        "reject",
      ]);
    }
    expect(availableActionsForStatus("published")).toEqual(["rollback"]);
    expect(availableActionsForStatus("verified")).toEqual(["rollback"]);
    expect(availableActionsForStatus("rolled_back")).toEqual([]);
    expect(availableActionsForStatus("sent_back")).toEqual([]);
    expect(availableActionsForStatus("dismissed")).toEqual([]);
  });

  it("derives replay-passed from outcome first, then status", () => {
    expect(
      approvalReplayPassed({ replayOutcome: "passed", replayStatus: "passed" }),
    ).toBe(true);
    expect(
      approvalReplayPassed({ replayOutcome: "pass", replayStatus: null }),
    ).toBe(true);
    expect(
      approvalReplayPassed({ replayOutcome: "success", replayStatus: null }),
    ).toBe(true);
    expect(
      approvalReplayPassed({ replayOutcome: null, replayStatus: "Passed" }),
    ).toBe(true);
    expect(
      approvalReplayPassed({ replayOutcome: null, replayStatus: "replay_passed" }),
    ).toBe(false);
    expect(approvalReplayPassed({ replayOutcome: null, replayStatus: null })).toBe(
      false,
    );
    expect(
      approvalReplayPassed({ replayOutcome: "failed", replayStatus: "passed" }),
    ).toBe(false);
    expect(
      approvalReplayPassed({ replayOutcome: null, replayStatus: "failed" }),
    ).toBe(false);
  });

  it("allows owner approve only when the latest replay passed", () => {
    expect(
      approvalActionDisabledReason(
        item({ replayOutcome: "passed", replayStatus: "passed" }),
        "approve",
        "owner",
      ),
    ).toBeNull();
    expect(
      approvalActionDisabledReason(
        item({ replayOutcome: null, replayStatus: "passed" }),
        "approve",
        " Owner ",
      ),
    ).toBeNull();

    const missingReplay = item({ replayOutcome: null, replayStatus: null });
    expect(approvalActionDisabledReason(missingReplay, "approve", "owner")).toBe(
      "Approve & publish is disabled — no replay has been recorded yet.",
    );

    for (const token of ["failed", "queued", "running", "error"]) {
      const row = item({ replayOutcome: null, replayStatus: token });
      expect(approvalActionDisabledReason(row, "approve", "owner")).toBe(
        `Approve & publish is disabled — the latest replay has not passed (${token}).`,
      );
    }

    const failedOutcome = item({
      replayOutcome: "failed",
      replayStatus: "passed",
    });
    expect(
      approvalActionDisabledReason(failedOutcome, "approve", "owner"),
    ).toBe(
      "Approve & publish is disabled — the latest replay has not passed (failed).",
    );
  });

  it("keeps non-approve actions available to owners regardless of replay", () => {
    const missingReplay = item({ replayOutcome: null, replayStatus: null });
    const failedReplay = item({
      replayOutcome: "failed",
      replayStatus: "failed",
    });
    for (const action of ["rollback", "send_back", "dismiss", "reject"] as const) {
      expect(
        approvalActionDisabledReason(missingReplay, action, "owner"),
      ).toBeNull();
      expect(
        approvalActionDisabledReason(failedReplay, action, "owner"),
      ).toBeNull();
    }
  });

  it("blocks every approval mutation for non-owner roles", () => {
    const passed = item({ replayOutcome: "passed", replayStatus: "passed" });
    for (const role of ["member", "Member", "viewer", "", null, undefined]) {
      for (const action of [
        "approve",
        "rollback",
        "send_back",
        "dismiss",
        "reject",
      ] as const) {
        expect(approvalActionDisabledReason(passed, action, role), action).toBe(
          APPROVAL_OWNER_ONLY_REASON,
        );
      }
    }
  });

  it("maps actions to canonical outcomes and encoded POST endpoints", () => {
    expect(canonicalActionStatus("approve")).toBe("published");
    expect(canonicalActionStatus("rollback")).toBe("rolled_back");
    expect(canonicalActionStatus("send_back")).toBe("sent_back");
    expect(canonicalActionStatus("dismiss")).toBe("dismissed");
    expect(canonicalActionStatus("reject")).toBe("sent_back");
    expect(APPROVALS_PATH).toBe("/app/approvals");
    expect(approvalActionPath("approve", "patch/1 2")).toBe(
      "/api/patches/patch%2F1%202/approve",
    );
    expect(approvalActionPath("rollback", "p1")).toBe(
      "/api/patches/p1/rollback",
    );
    expect(approvalActionPath("send_back", "p1")).toBe(
      "/api/patches/p1/send-back",
    );
    expect(approvalActionPath("dismiss", "p1")).toBe(
      "/api/patches/p1/dismiss",
    );
    expect(approvalActionPath("reject", "p1")).toBe(
      "/api/patches/p1/reject",
    );
  });

  it("provides distinct row and confirmation copy for every action", () => {
    expect(approvalActionCopy("approve")).toMatchObject({
      label: "Approve & publish",
      confirmLabel: "Confirm approve & publish",
      pendingLabel: "Publishing…",
      rowVariant: "default",
      dialogVariant: "default",
    });
    expect(approvalActionCopy("send_back")).toMatchObject({
      label: "Send back",
      confirmLabel: "Confirm send back",
      pendingLabel: "Sending back…",
      rowVariant: "outline",
    });
    expect(approvalActionCopy("dismiss")).toMatchObject({
      label: "Dismiss",
      confirmLabel: "Confirm dismiss",
      pendingLabel: "Dismissing…",
      rowVariant: "destructive-outline",
    });
    expect(approvalActionCopy("rollback")).toMatchObject({
      label: "Rollback",
      confirmLabel: "Confirm rollback",
      pendingLabel: "Rolling back…",
      rowVariant: "destructive-outline",
    });
    expect(approvalActionCopy("reject")).toMatchObject({
      label: "Reject",
      confirmLabel: "Confirm reject",
      pendingLabel: "Rejecting…",
      rowVariant: "destructive-outline",
      dialogVariant: "destructive-outline",
    });
    for (const action of [
      "approve",
      "rollback",
      "send_back",
      "dismiss",
      "reject",
    ] as const) {
      const copy = approvalActionCopy(action);
      expect(copy.label).not.toBe(copy.confirmLabel);
      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.description.length).toBeGreaterThan(0);
    }
    expect(approvalFeedbackTitle("approve", "conflict")).toBe("Publish conflict");
    expect(approvalFeedbackTitle("approve", "error")).toBe(
      "Approve & publish failed",
    );
    expect(approvalFeedbackTitle("rollback", "error")).toBe("Rollback failed");
  });
});

describe("approval queue reducers", () => {
  it("selects visible rows, hides terminal rejections, and dedupes", () => {
    const rows = [
      item({ id: "awaiting" }),
      item({ id: "published", status: "published" }),
      item({ id: "sent-back", status: "sent_back" }),
      item({ id: "dismissed", status: "dismissed" }),
      item({ id: "rejected", status: "rejected" }),
      item({ id: "rolled", status: "rolled_back" }),
      item({ id: "awaiting", status: "published" }),
    ];
    expect(visibleApprovalQueue(rows).map((row) => row.id)).toEqual([
      "awaiting",
      "published",
      "rolled",
    ]);
    expect(visibleApprovalQueue(rows)[0]?.status).toBe("awaiting_approval");
  });

  it("updates an approved row to published in place and keeps its data", () => {
    const rows = [
      item({
        diff: {
          added: ["Added"],
          removed: [],
          changed: [],
        },
        ops: [
          {
            op: "set_retry",
            nodeId: "HTTP",
            path: null,
            mode: null,
            value: undefined,
            retries: 2,
            retryOnFail: true,
          },
        ],
      }),
    ];
    const updated = applyApprovalSuccess(rows, PATCH_ID, "approve", {
      item: item({
        status: "published",
        diff: { added: [], removed: [], changed: [] },
        ops: [],
        publishedAt: "2026-03-05T11:00:00.000Z",
      }),
      status: "published",
    });
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({
      id: PATCH_ID,
      status: "published",
      publishedAt: "2026-03-05T11:00:00.000Z",
      failureId: FAILURE_ID,
      riskLevel: "low",
      replayOutcome: "passed",
    });
    // Partial mutation bodies keep existing diff/ops details.
    expect(updated[0]?.diff.added).toEqual(["Added"]);
    expect(updated[0]?.ops).toHaveLength(1);
    expect(visibleApprovalQueue(updated)[0]?.status).toBe("published");
  });

  it("merges the canonical outcome when a 200 body is unparseable", () => {
    const rows = [item({ status: "awaiting_approval" })];
    const updated = applyApprovalSuccess(rows, PATCH_ID, "approve", {
      item: null,
      status: "published",
    });
    expect(updated[0]).toMatchObject({
      id: PATCH_ID,
      status: "published",
      failureId: FAILURE_ID,
    });
    expect(
      applyApprovalSuccess(rows, PATCH_ID, "approve", { item: null })[0]
        ?.status,
    ).toBe("published");
  });

  it("leaves rows untouched on failure", () => {
    const rows = [item({ status: "awaiting_approval" })];
    const unchanged = applyApprovalFailure(rows);
    expect(unchanged).toBe(rows);
    expect(unchanged[0]?.status).toBe("awaiting_approval");
  });

  it("removes rows after send-back and dismiss", () => {
    const rows = [
      item({ id: "one", status: "awaiting_approval" }),
      item({ id: "two", status: "awaiting_approval" }),
    ];
    expect(
      applyApprovalSuccess(rows, "one", "send_back", {
        item: item({ id: "one", status: "sent_back" }),
        status: "sent_back",
      }).map((row) => row.id),
    ).toEqual(["two"]);
    expect(
      applyApprovalSuccess(rows, "two", "dismiss", {
        item: item({ id: "two", status: "dismissed" }),
        status: "dismissed",
      }).map((row) => row.id),
    ).toEqual(["one"]);
    expect(
      applyApprovalSuccess(rows, "one", "send_back", {
        item: null,
        status: "rejected",
      }).map((row) => row.id),
    ).toEqual(["two"]);
    expect(
      applyApprovalSuccess(rows, "one", "reject", {
        item: item({ id: "one", status: "rejected" }),
        status: "rejected",
      }).map((row) => row.id),
    ).toEqual(["two"]);
  });

  it("updates a published row to rolled_back and keeps it visible", () => {
    const rows = [item({ status: "published", publishedAt: "2026-03-05T11:00:00.000Z" })];
    const updated = applyApprovalSuccess(rows, PATCH_ID, "rollback", {
      item: item({
        status: "rolled_back",
        rolledBackAt: "2026-03-05T12:00:00.000Z",
      }),
      status: "rolled_back",
    });
    expect(updated[0]).toMatchObject({
      id: PATCH_ID,
      status: "rolled_back",
      rolledBackAt: "2026-03-05T12:00:00.000Z",
    });
    expect(visibleApprovalQueue(updated).map((row) => row.status)).toEqual([
      "rolled_back",
    ]);
    expect(availableActionsForStatus(updated[0]?.status ?? "")).toEqual([]);
  });

  it("stores and clears row feedback immutably", () => {
    const entry: ApprovalRowFeedback = {
      patchId: PATCH_ID,
      action: "approve",
      kind: "conflict",
      message: "workflow review pending (reason: review_pending)",
    };
    const withFeedback = setApprovalFeedback({}, entry);
    expect(withFeedback[PATCH_ID]).toEqual(entry);
    const cleared = clearApprovalFeedback(withFeedback, PATCH_ID);
    expect(cleared).toEqual({});
    expect(withFeedback[PATCH_ID]).toEqual(entry);
    expect(clearApprovalFeedback(cleared, "missing")).toBe(cleared);
  });
});

describe("approval presentation helpers", () => {
  it("summarizes diff counts, targets, ops, and replay outcomes", () => {
    expect(
      approvalDiffCounts({
        added: ["A", "B"],
        removed: ["C"],
        changed: [{ node: "N", path: "p", before: 1, after: 2 }],
      }),
    ).toEqual({ total: 4, added: 2, removed: 1, changed: 1 });
    expect(approvalDiffCountLabel(1)).toBe("1 change");
    expect(approvalDiffCountLabel(2)).toBe("2 changes");
    expect(approvalOpCountLabel(1)).toBe("1 op");
    expect(approvalOpCountLabel(3)).toBe("3 ops");
    expect(
      approvalTargetLabels({
        diff: {
          added: ["A"],
          removed: ["C"],
          changed: [{ node: null, path: "nodes.N.parameters", before: 1, after: 2 }],
        },
        ops: [
          {
            op: "set_retry",
            nodeId: "HTTP",
            path: null,
            mode: null,
            value: undefined,
            retries: 1,
            retryOnFail: true,
          },
        ],
        changedNodes: ["A", "HTTP"],
      }),
    ).toEqual(["A", "HTTP", "C", "nodes.N.parameters", "set_retry · HTTP"]);
    expect(
      opSummaryLabel({
        op: "set_retry",
        nodeId: null,
        path: null,
        mode: null,
        value: undefined,
        retries: null,
        retryOnFail: null,
      }),
    ).toBe("set_retry");
    expect(
      opSummaryLabel({
        op: "set_retry",
        nodeId: "HTTP",
        path: null,
        mode: null,
        value: undefined,
        retries: 1,
        retryOnFail: true,
      }),
    ).toBe("set_retry · HTTP");
  });

  it("maps replay summaries and shared semantic badge variants", () => {
    expect(approvalReplaySummary({ replayOutcome: "passed", replayStatus: "passed" })).toEqual({
      label: "Replay passed",
      variant: "success",
    });
    expect(approvalReplaySummary({ replayOutcome: "failed", replayStatus: "failed" })).toEqual({
      label: "Replay failed",
      variant: "error",
    });
    expect(approvalReplaySummary({ replayOutcome: "queued", replayStatus: "queued" })).toEqual({
      label: "Replay queued",
      variant: "info",
    });
    expect(approvalReplaySummary({ replayOutcome: null, replayStatus: "running" })).toEqual({
      label: "Replay running",
      variant: "info",
    });
    expect(approvalReplaySummary({ replayOutcome: null, replayStatus: null })).toEqual({
      label: "No replay",
      variant: "outline",
    });
    expect(riskBadgeVariant("low")).toBe("success");
    expect(riskBadgeVariant("medium")).toBe("warning");
    expect(riskBadgeVariant("high")).toBe("error");
    expect(outcomeBadgeVariant("passed")).toBe("success");
    expect(outcomeBadgeVariant("failed")).toBe("error");
    expect(statusBadgeVariant("published")).toBe("success");
    expect(statusBadgeVariant("rolled_back")).toBe("secondary");
  });

  it("normalizes patch lifecycle status labels and semantic variants", () => {
    const aliasCases: Array<[string, string, string]> = [
      ["patched", "patch_ready", "warning"],
      ["patching", "patch_ready", "warning"],
      ["patchReady", "patch_ready", "warning"],
      ["flagged", "awaiting_approval", "warning"],
      ["Awaiting-Approval", "awaiting_approval", "warning"],
      ["promoted", "published", "success"],
      ["reverted", "rolled_back", "secondary"],
      ["rolledback", "rolled_back", "secondary"],
      ["sentBack", "sent_back", "secondary"],
    ];
    for (const [raw, label, variant] of aliasCases) {
      expect(patchStatusLabel(raw), raw).toBe(label);
      expect(patchStatusBadgeVariant(raw), raw).toBe(variant);
    }
    const canonicalCases: Array<[string, string]> = [
      ["patch_ready", "warning"],
      ["awaiting_approval", "warning"],
      ["approved", "info"],
      ["publishing", "info"],
      ["published", "success"],
      ["verified", "success"],
      ["rolled_back", "secondary"],
      ["sent_back", "secondary"],
      ["dismissed", "secondary"],
      ["rejected", "secondary"],
    ];
    for (const [token, variant] of canonicalCases) {
      expect(normalizePatchStatusKey(token), token).toBe(token);
      expect(patchStatusLabel(token), token).toBe(token);
      expect(patchStatusBadgeVariant(token), token).toBe(variant);
    }
    // Patch lifecycle statuses stay distinct from PRD failure pills.
    expect(patchStatusLabel("rejected")).toBe("rejected");
    expect(patchStatusLabel("rejected")).not.toBe("dismissed");

    expect(normalizePatchStatusKey("  ")).toBe("");
    expect(patchStatusLabel("  ")).toBe("unknown");
    expect(patchStatusBadgeVariant("  ")).toBe("outline");
    expect(normalizePatchStatusKey("Custom-State")).toBe("custom_state");
    expect(patchStatusLabel("Custom-State")).toBe("custom_state");
    expect(patchStatusBadgeVariant("Custom-State")).toBe("outline");
  });
});

describe("approvals transport client", () => {
  it("GETs /api/approvals same-origin with no-store and parses items", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchFn = (async (
      url: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      calls.push({ url: String(url), init });
      return jsonResponse({ ok: true, approvals: [serverItem()], queue: [] });
    }) as typeof fetch;
    const result = await fetchApprovals(fetchFn);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: PATCH_ID,
        status: "awaiting_approval",
        riskLevel: "low",
      });
    }
    expect(calls[0]?.url).toBe("/api/approvals");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json" },
    });
  });

  it("falls back to the queue array and maps GET failures", async () => {
    const queueFetch = (async (): Promise<Response> =>
      jsonResponse({ ok: true, queue: [serverItem({ patch_id: "patch-q" })] })) as typeof fetch;
    const queueResult = await fetchApprovals(queueFetch);
    expect(queueResult.ok).toBe(true);
    if (queueResult.ok) expect(queueResult.items[0]?.id).toBe("patch-q");

    const network = (async (): Promise<Response> => {
      throw new Error("offline");
    }) as typeof fetch;
    expect(await fetchApprovals(network)).toMatchObject({
      ok: false,
      error: "network",
    });

    const unauthorized = (async (): Promise<Response> =>
      jsonResponse({ error: "unauthorized" }, 401)) as typeof fetch;
    expect(await fetchApprovals(unauthorized)).toMatchObject({
      ok: false,
      error: "unauthorized",
    });

    const forbidden = (async (): Promise<Response> =>
      jsonResponse({ error: "forbidden" }, 403)) as typeof fetch;
    expect(await fetchApprovals(forbidden)).toMatchObject({
      ok: false,
      error: "forbidden",
    });

    const serverError = (async (): Promise<Response> =>
      jsonResponse({ error: "boom" }, 500)) as typeof fetch;
    expect(await fetchApprovals(serverError)).toMatchObject({
      ok: false,
      error: "server",
    });

    const malformed = (async (): Promise<Response> =>
      jsonResponse({ ok: true, approvals: "nope" })) as typeof fetch;
    expect(await fetchApprovals(malformed)).toMatchObject({
      ok: false,
      error: "malformed",
    });

    const nonJson = (async (): Promise<Response> =>
      new Response("not json", { status: 200 })) as typeof fetch;
    expect(await fetchApprovals(nonJson)).toMatchObject({
      ok: false,
      error: "malformed",
    });
  });

  it("POSTs every action to its encoded /api/patches/:id route", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchFn = (async (
      url: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      calls.push({ url: String(url), init });
      const action = String(url).split("/").pop();
      const status = action === "approve"
        ? "published"
        : action === "rollback"
          ? "rolled_back"
          : action === "send-back"
            ? "sent_back"
            : action === "reject"
              ? "sent_back"
              : "dismissed";
      return jsonResponse(
        serverItem({
          status,
          patch_status: status,
          ...(action === "rollback"
            ? { rolled_back_at: "2026-03-05T12:00:00.000Z" }
            : {}),
        }),
      );
    }) as typeof fetch;

    const approve = await performApprovalAction("patch/1", "approve", fetchFn);
    expect(approve).toMatchObject({
      ok: true,
      status: "published",
      item: { id: PATCH_ID, status: "published" },
    });
    await performApprovalAction("patch-1", "rollback", fetchFn);
    await performApprovalAction("patch-1", "send_back", fetchFn);
    await performApprovalAction("patch-1", "dismiss", fetchFn);
    await performApprovalAction("patch-1", "reject", fetchFn);

    expect(calls.map((call) => call.url)).toEqual([
      "/api/patches/patch%2F1/approve",
      "/api/patches/patch-1/rollback",
      "/api/patches/patch-1/send-back",
      "/api/patches/patch-1/dismiss",
      "/api/patches/patch-1/reject",
    ]);
    for (const call of calls) {
      expect(call.init).toMatchObject({
        method: "POST",
        credentials: "same-origin",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: "{}",
      });
    }
  });

  it("yields canonical status when a 200 body cannot be parsed", async () => {
    const emptyBody = (async (): Promise<Response> =>
      new Response("", { status: 200 })) as typeof fetch;
    expect(await performApprovalAction("p1", "approve", emptyBody)).toEqual({
      ok: true,
      item: null,
      status: "published",
    });
    const emptyObject = (async (): Promise<Response> =>
      jsonResponse({ ok: true })) as typeof fetch;
    expect(await performApprovalAction("p1", "rollback", emptyObject)).toEqual({
      ok: true,
      item: null,
      status: "rolled_back",
    });
    const sentBackBody = (async (): Promise<Response> =>
      jsonResponse({ ok: true, status: "sent_back" })) as typeof fetch;
    const sentBack = await performApprovalAction("p1", "send_back", sentBackBody);
    expect(sentBack.ok).toBe(true);
    if (sentBack.ok) expect(sentBack.status).toBe("sent_back");
    const rejectedBody = (async (): Promise<Response> =>
      jsonResponse({ ok: true })) as typeof fetch;
    const rejected = await performApprovalAction("p1", "reject", rejectedBody);
    expect(rejected).toEqual({ ok: true, item: null, status: "sent_back" });
  });

  it("shows the exact API message on 409 conflicts", async () => {
    const message = "workflow review pending (reason: review_pending)";
    const conflict = (async (): Promise<Response> =>
      jsonResponse(
        {
          error: "publish_conflict",
          message,
          patch_status: "awaiting_approval",
        },
        409,
      )) as typeof fetch;
    const result = await performApprovalAction("p1", "approve", conflict);
    expect(result).toEqual({
      ok: false,
      error: "conflict",
      message,
    });

    const conflictWithoutBody = (async (): Promise<Response> =>
      new Response("", { status: 409 })) as typeof fetch;
    const fallback = await performApprovalAction(
      "p1",
      "approve",
      conflictWithoutBody,
    );
    expect(fallback).toMatchObject({ ok: false, error: "conflict" });
    if (!fallback.ok) {
      expect(fallback.message.length).toBeGreaterThan(0);
    }
  });

  it("maps mutation auth, not-found, server, and network failures", async () => {
    const unauthorized = (async (): Promise<Response> =>
      jsonResponse({ error: "unauthorized" }, 401)) as typeof fetch;
    expect(await performApprovalAction("p1", "approve", unauthorized)).toMatchObject({
      ok: false,
      error: "unauthorized",
    });
    const forbidden = (async (): Promise<Response> =>
      jsonResponse({ error: "forbidden" }, 403)) as typeof fetch;
    expect(await performApprovalAction("p1", "approve", forbidden)).toMatchObject({
      ok: false,
      error: "forbidden",
    });
    const notFound = (async (): Promise<Response> =>
      jsonResponse({ error: "not_found" }, 404)) as typeof fetch;
    expect(await performApprovalAction("p1", "approve", notFound)).toMatchObject({
      ok: false,
      error: "not_found",
    });
    const upstream = (async (): Promise<Response> =>
      jsonResponse({ error: "publish_failed", message: "n8n unreachable" }, 502)) as typeof fetch;
    expect(await performApprovalAction("p1", "approve", upstream)).toEqual({
      ok: false,
      error: "server",
      message: "n8n unreachable",
    });
    const serverError = (async (): Promise<Response> =>
      jsonResponse({ error: "boom" }, 500)) as typeof fetch;
    const result = await performApprovalAction("p1", "approve", serverError);
    expect(result).toMatchObject({ ok: false, error: "server" });
    const network = (async (): Promise<Response> => {
      throw new Error("offline");
    }) as typeof fetch;
    expect(await performApprovalAction("p1", "approve", network)).toMatchObject({
      ok: false,
      error: "network",
    });
  });
});
