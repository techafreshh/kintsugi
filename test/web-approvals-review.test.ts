import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseSelectedPatchId } from "../apps/web/features/approvals/actions.js";
import { parseApprovalItem } from "../apps/web/features/approvals/parse.js";
import { filterApprovalQueueByPatch } from "../apps/web/features/approvals/queue.js";
import type { ApprovalQueueItem } from "../apps/web/features/approvals/types.js";
import {
  REVIEW_LINK_NO_PATCH_REASON,
  approvalReviewLink,
  isApprovalReviewableStatus,
} from "../apps/web/features/failures/detail/review-actions.js";
import type {
  FailureDetail,
  FailureDetailPatch,
} from "../apps/web/features/failures/detail/types.js";

/**
 * Behavior + static contracts for issue #417: enriched approval payload
 * parsing, approval review link, `?patch=` selection, review composition,
 * UI ledger, and AGENTS module map.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function queueItem(
  id: string,
  overrides: Partial<ApprovalQueueItem> = {},
): ApprovalQueueItem {
  return {
    id,
    approvalId: null,
    failureId: "failure-1",
    status: "patch_ready",
    failureStatus: "patched",
    riskLevel: "low",
    workflowId: "wf-1",
    instanceId: "inst-1",
    createdAt: "2026-03-05T10:00:00.000Z",
    updatedAt: "2026-03-05T10:00:00.000Z",
    publishedAt: null,
    rolledBackAt: null,
    diff: { added: [], removed: [], changed: [] },
    ops: [],
    changedNodes: [],
    replayOutcome: "passed",
    replayStatus: "passed",
    diagnosis: null,
    replay: null,
    ...overrides,
  };
}

function patch(id: string, status: string): FailureDetailPatch {
  return {
    id,
    status,
    riskLevel: "low",
    diff: { added: [], removed: [], changed: [] },
    ops: [],
    createdAt: null,
    updatedAt: null,
  };
}

function detail(overrides: Partial<FailureDetail> = {}): FailureDetail {
  return {
    id: "failure-1",
    status: "patched",
    instanceId: null,
    workflowId: null,
    executionId: null,
    errorMessage: null,
    refusalReason: null,
    createdAt: null,
    updatedAt: null,
    verifiedAt: null,
    verifiedExecutionId: null,
    mttrMs: null,
    timeline: [],
    diagnosis: null,
    patches: [],
    replays: [],
    traces: [],
    artifacts: [],
    recurrence: null,
    ...overrides,
  };
}

describe("approval review payload parsing", () => {
  it("parses diagnosis, evidence, and the full latest replay report", () => {
    const parsed = parseApprovalItem({
      patch_id: "patch-1",
      status: "patch_ready",
      risk_level: "Low",
      diagnosis: {
        id: "diag-1",
        failure_class: "rate_limit",
        summary: "Rate limited",
        root_cause: "Provider returned 429",
        confidence: 0.9,
        rule_hits: ["http_429"],
        evidence: [
          {
            kind: "node_error",
            node: "HTTP Request",
            path: "nodes.HTTP Request.parameters.url",
            quote: "HTTP 429 Too Many Requests",
          },
        ],
        affected_nodes: ["HTTP Request"],
        recommended_fix: "Add retry with backoff.",
      },
      replay: {
        id: "replay-1",
        status: "passed",
        outcome: "passed",
        runner_type: "runner",
        assertions: [
          {
            name: "failing_node_succeeds",
            type: "failing_node_succeeds",
            passed: true,
            message: "Recovered",
          },
          {
            name: "zero_live_outbound_calls",
            type: "zero_live_outbound_calls",
            passed: true,
          },
        ],
        mocked_calls: 2,
        violations: 0,
        duration_ms: 800,
        logs_object_key: "tenant/t1/replay-logs-1",
        created_at: "2026-03-05T10:02:00.000Z",
      },
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.riskLevel).toBe("low");
    expect(parsed?.diagnosis).toMatchObject({
      failureClass: "rate_limit",
      rootCause: "Provider returned 429",
      ruleHits: ["http_429"],
      recommendedFix: "Add retry with backoff.",
    });
    expect(parsed?.diagnosis?.evidence).toEqual([
      {
        kind: "node_error",
        node: "HTTP Request",
        path: "nodes.HTTP Request.parameters.url",
        quote: "HTTP 429 Too Many Requests",
      },
    ]);
    expect(parsed?.replay).toMatchObject({
      id: "replay-1",
      status: "passed",
      outcome: "passed",
      runnerType: "runner",
      mockedCalls: 2,
      violations: 0,
      durationMs: 800,
      logsArtifactHref: "/api/artifacts/replay-logs-1",
      assertions: [
        {
          name: "failing_node_succeeds",
          type: "failing_node_succeeds",
          passed: true,
          message: "Recovered",
        },
        {
          name: "zero_live_outbound_calls",
          type: "zero_live_outbound_calls",
          passed: true,
          message: null,
        },
      ],
    });
    expect(parsed?.replayOutcome).toBe("passed");
    expect(parsed?.replayStatus).toBe("passed");
  });

  it("uses top-level evidence fallback and replay_report alias", () => {
    const evidence = [
      {
        kind: "text",
        node: "Set",
        path: "nodes.Set.parameters",
        quote: "undefined field",
      },
    ];
    const parsed = parseApprovalItem({
      patch_id: "patch-2",
      diagnosis: { root_cause: "Missing field" },
      evidence,
      replay_report: {
        id: "replay-2",
        status: "failed",
        outcome: "failed",
        assertions: [{ name: "output_shape", passed: false }],
      },
    });
    expect(parsed?.diagnosis?.rootCause).toBe("Missing field");
    expect(parsed?.diagnosis?.evidence).toEqual(evidence);
    expect(parsed?.replay?.assertions).toEqual([
      {
        name: "output_shape",
        type: "output_shape",
        passed: false,
        message: null,
      },
    ]);
    expect(parsed?.replayOutcome).toBe("failed");

    const evidenceOnly = parseApprovalItem({
      patch_id: "patch-3",
      evidence,
    });
    expect(evidenceOnly?.diagnosis?.evidence).toEqual(evidence);
    expect(evidenceOnly?.replay).toBeNull();
  });
});

describe("failure detail approval review link", () => {
  it("enables review for patch_ready and other reviewable patch statuses", () => {
    for (const status of [
      "patch_ready",
      "awaiting_approval",
      "approved",
      "patched",
      "published",
      "verified",
      "rolled_back",
    ]) {
      expect(isApprovalReviewableStatus(status), status).toBe(true);
      const link = approvalReviewLink(
        detail({ status: "patched", patches: [patch("patch-1", status)] }),
      );
      expect(link).toEqual({
        available: true,
        href: "/app/approvals?patch=patch-1",
        reason: null,
      });
    }
  });

  it("uses the latest patch and disables hidden terminal patch statuses", () => {
    const olderReady = patch("patch-old", "patch_ready");
    const newerSentBack = patch("patch-new", "sent_back");
    const link = approvalReviewLink(
      detail({ patches: [olderReady, newerSentBack] }),
    );
    expect(link.available).toBe(false);
    expect(link.href).toBe("/app/approvals?patch=patch-new");
    expect(link.reason).toContain("sent_back");
    for (const status of ["sent_back", "dismissed", "rejected"]) {
      expect(isApprovalReviewableStatus(status), status).toBe(false);
      expect(
        approvalReviewLink(detail({ patches: [patch("p1", status)] })).available,
        status,
      ).toBe(false);
    }
  });

  it("handles patch-less failures and missing patches with explicit reasons", () => {
    expect(
      approvalReviewLink(detail({ status: "awaiting_approval" })),
    ).toEqual({
      available: true,
      href: "/app/approvals",
      reason: null,
    });
    const unavailable = approvalReviewLink(detail({ status: "diagnosed" }));
    expect(unavailable).toEqual({
      available: false,
      href: "/app/approvals",
      reason: REVIEW_LINK_NO_PATCH_REASON,
    });
  });
});

describe("approval queue patch selection", () => {
  it("parses ?patch= from search strings and rejects blank values", () => {
    expect(parseSelectedPatchId("?patch=patch-1")).toBe("patch-1");
    expect(parseSelectedPatchId("patch=patch-1")).toBe("patch-1");
    expect(parseSelectedPatchId("?patch=patch%2F1&x=2")).toBe("patch/1");
    expect(parseSelectedPatchId("?x=1#hash")).toBeNull();
    expect(parseSelectedPatchId("?patch=%20%20")).toBeNull();
    for (const search of ["", "?", "?patch=", null, undefined]) {
      expect(parseSelectedPatchId(search)).toBeNull();
    }
  });

  it("filters the queue to a matching patch and falls back to all rows", () => {
    const rows = [
      queueItem("patch-1"),
      queueItem("patch-2", { status: "published" }),
    ];
    expect(filterApprovalQueueByPatch(rows, "patch-2")).toEqual([rows[1]]);
    expect(filterApprovalQueueByPatch(rows, "missing")).toEqual(rows);
    expect(filterApprovalQueueByPatch(rows, null)).toEqual(rows);
    expect(filterApprovalQueueByPatch(rows, "  ")).toEqual(rows);
    expect(rows).toHaveLength(2);
  });
});

describe("approval review static contracts", () => {
  const approvalsDir = "apps/web/features/approvals";
  const detailDir = "apps/web/features/failures/detail";

  it("composes shared failure detail review cards in approval rows", () => {
    for (const file of [
      "approval-review.tsx",
      "approval-row.tsx",
      "parse.ts",
      "queue.ts",
      "actions.ts",
    ]) {
      expect(existsSync(`${approvalsDir}/${file}`), file).toBe(true);
    }
    const review = read(`${approvalsDir}/approval-review.tsx`);
    expect(review).toContain("DiagnosisCard");
    expect(review).toContain("ReplayCard");
    expect(review).toContain("PatchDiffBody");
    expect(review).toContain("Side-by-side diff");
    expect(review).not.toContain("PatchCard");
    expect(review).not.toContain("riskBadgeVariant");
    const row = read(`${approvalsDir}/approval-row.tsx`);
    expect(row).toContain("<ApprovalReview");
    expect(row).toContain("AgentApproval2");
    expect(row).toContain("selected?: boolean");
    const rowVendor = read("apps/web/components/techa/app-ui/agent-approval/AgentApproval2.tsx");
    expect(rowVendor).toContain('data-state={selected ? "selected" : undefined}');
    const parse = read(`${approvalsDir}/parse.ts`);
    expect(parse).toContain("parseDiagnosis");
    expect(parse).toContain("parseReplay");
    expect(parse).toContain("parseDiff");
    expect(parse).toContain("parsePatchOp");
    expect(parse).not.toContain("function parseDiff(");
    const page = read(`${approvalsDir}/approvals-page.tsx`);
    expect(page).toContain("useSearchParams");
    expect(page).toContain("Suspense");
    expect(page).toContain("<ApprovalsLoadingState />");
    expect(page).toContain("parseSelectedPatchId");
    expect(page).toContain("filterApprovalQueueByPatch");
    expect(page).toContain("Show all patches");
    expect(page).toContain("APPROVALS_PATH");
    expect(page).toContain("is not in the current queue");
    expect(page).not.toContain("window.location.search");
    expect(page).not.toContain("popstate");
  });

  it("extracts shared failure detail parsers, diff body, and review link", () => {
    for (const file of [
      "parse-diagnosis.ts",
      "parse-patch.ts",
      "parse-replay.ts",
      "patch-diff.tsx",
      "review-actions.ts",
    ]) {
      expect(existsSync(`${detailDir}/${file}`), file).toBe(true);
    }
    const parse = read(`${detailDir}/parse.ts`);
    expect(parse).toContain("parseDiagnosis");
    expect(parse).toContain("parsePatch");
    expect(parse).toContain("parseReplay");
    expect(parse).not.toContain("function parseDiagnosis(");
    expect(parse).not.toContain("function parseReplay(");
    const patchCard = read(`${detailDir}/patch-card.tsx`);
    expect(patchCard).toContain("PatchDiffBody");
    expect(patchCard).not.toContain("<Table");
    const patchDiff = read(`${detailDir}/patch-diff.tsx`);
    expect(patchDiff).toContain("PatchDiffBody");
    expect(patchDiff).toContain("ToolCalls3");
    const patchDiffVendor = read("apps/web/components/techa/app-ui/tool-calls/ToolCalls3.tsx");
    expect(patchDiffVendor).toContain("TTable");
    expect(patchDiffVendor).toContain("Patch diff");
    const header = read(`${detailDir}/detail-header.tsx`);
    expect(header).toContain("approvalReviewLink");
    expect(header).toContain("reviewLink.available");
    expect(header).toContain("Review in approvals");
    expect(header).not.toContain("awaiting_approval");
  });

  it("records the issue #417 reuse and module map", () => {
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #417");
    expect(ledger).toContain("DiagnosisCard");
    expect(ledger).toContain("PatchDiffBody");
    const agents = read("AGENTS.md");
    expect(agents).toContain("approval-review.tsx");
    expect(agents).toContain("review-actions.ts");
    expect(agents).toContain("patch-diff.tsx");
    expect(agents).toContain("parse-diagnosis.ts");
  });

  it("records the issue #428 deep-link selection contracts", () => {
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #428");
    expect(ledger).toContain("selected-row");
    const agents = read("AGENTS.md");
    expect(agents).toContain("useSearchParams");
    expect(agents).toContain("missing-patch notices");
  });
});
