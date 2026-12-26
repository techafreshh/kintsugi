import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static contracts for the approvals route, feature module boundaries,
 * approved coss primitives, confirmation/pending/error markup, responsive
 * action bar, UI ledger, AGENTS.md map, and failures-queue link (issue #106).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

describe("approvals route and UI contracts", () => {
  const featureDir = "apps/web/features/approvals";
  const route = "apps/web/app/(app)/app/approvals/page.tsx";

  it("composes the approvals feature through a thin route", () => {
    expect(existsSync(route)).toBe(true);
    const source = read(route);
    expect(source).toContain('from "@/features/approvals"');
    expect(source).toContain("<ApprovalsPage />");
    expect(source).not.toContain("SectionPlaceholder");
    expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
    expect(source).not.toContain("/api/");
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("ships the approvals feature modules under apps/web/features/approvals", () => {
    for (const file of [
      "types.ts",
      "parse.ts",
      "actions.ts",
      "queue.ts",
      "format.ts",
      "client.ts",
      "approval-diff-summary.tsx",
      "approval-review.tsx",
      "approval-row.tsx",
      "approval-states.tsx",
      "confirm-dialog.tsx",
      "approvals-page.tsx",
      "index.ts",
    ]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const page = read(`${featureDir}/approvals-page.tsx`);
    expect(page).toContain('"use client"');
    expect(page).toContain("fetchApprovals");
    expect(page).toContain("performApprovalAction");
    expect(page).toContain("visibleApprovalQueue");
    expect(page).toContain("applyApprovalSuccess");
    expect(page).toContain("applyApprovalFailure");
    expect(page).toContain("setApprovalFeedback");
    expect(page).toContain("<ApprovalsLoadingState");
    expect(page).toContain("<ApprovalsErrorState");
    expect(page).toContain("<ApprovalsEmptyState");
    expect(page).toContain("<ApprovalRow");
    expect(page).toContain("<ConfirmApprovalDialog");
    expect(page).toContain("Approvals");
    expect(page).toContain("parseSelectedPatchId");
    expect(page).toContain("filterApprovalQueueByPatch");
    expect(page).toContain("useSearchParams");
    expect(page).toContain("Suspense");
    expect(page).toContain("Show all patches");
    expect(page).toContain("APPROVALS_PATH");
    expect(page).toContain("useAuth");
    expect(page).toContain("const role = auth?.role ?? null");
    expect(page).toContain("role={role}");
    expect(page).toContain("approvalActionDisabledReason(item, action, role)");
    expect(page).not.toContain("window.location.search");
    expect(page).not.toContain("popstate");
  });

  it("reuses Techa approval row, states, summary, and dialog components", () => {
    const row = read(`${featureDir}/approval-row.tsx`);
    expect(row).toContain('from "@/components/techa/app-ui/agent-approval/AgentApproval2"');
    expect(row).toContain("AgentApproval2");
    expect(row).toContain("failureDetailPath");
    expect(row).toContain("formatTimestamp");
    expect(row).toContain("ApprovalDiffSummary");
    expect(row).toContain("ApprovalReview");
    expect(row).toContain("approvalActionDisabledReason");
    expect(row).toContain("role: string | null");
    expect(row).toContain("selected?: boolean");
    const rowVendor = read("apps/web/components/techa/app-ui/agent-approval/AgentApproval2.tsx");
    for (const token of [
      'from "@/components/techa/kit"',
      "TCard",
      "TBadge",
      "TButton",
      "TAlert",
      "data-slot=\"approval-action-reason\"",
      "text-pretty",
      'aria-live="polite"',
      "No further approval actions are available.",
      "flex-col gap-2",
      "sm:flex-row",
      "w-full sm:w-auto",
      "min-w-0",
      'data-state={selected ? "selected" : undefined}',
    ]) {
      expect(rowVendor, token).toContain(token);
    }

    const summary = read(`${featureDir}/approval-diff-summary.tsx`);
    expect(summary).toContain("<TBadge");
    expect(summary).toContain("approvalDiffCountLabel");
    expect(summary).toContain("No diff or operations were recorded for this patch.");
    const format = read(`${featureDir}/format.ts`);
    expect(format).toContain("changes");
    expect(format).toContain("change");

    const review = read(`${featureDir}/approval-review.tsx`);
    expect(review).toContain("DiagnosisCard");
    expect(review).toContain("ReplayCard");
    expect(review).toContain("PatchDiffBody");
    expect(review).toContain("Side-by-side diff");
    expect(review).toContain("min-w-0");

    const states = read(`${featureDir}/approval-states.tsx`);
    expect(states).toContain("TSkeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain("EmptyState1");
    expect(states).toContain("EmptyState4");
    expect(states).toContain("TButton");
    expect(states).toContain("Retry");
    expect(states).toContain("Could not load approvals");
  });

  it("uses the Techa AppDialog2 / TDialog confirmation with pending guards", () => {
    const dialog = read(`${featureDir}/confirm-dialog.tsx`);
    expect(dialog).toContain('from "@/components/techa/app-ui/app-dialog/AppDialog2"');
    expect(dialog).toContain("AppDialog2");
    expect(dialog).toContain("approvalActionCopy");
    expect(dialog).toContain("pending={pending}");
    expect(dialog).not.toContain("window.confirm");
    const vendor = read("apps/web/components/techa/app-ui/app-dialog/AppDialog2.tsx");
    expect(vendor).toContain("<TDialog");
    expect(vendor).toContain("title={title}");
    expect(vendor).toContain("loading={pending}");
    expect(vendor).toContain("disabled={pending}");
    expect(vendor).toContain("Cancel");
    expect(vendor).toContain("confirmLabel");
    const actions = read(`${featureDir}/actions.ts`);
    expect(actions).toContain("Approve & publish");
    expect(actions).toContain("Confirm approve & publish");
    expect(actions).toContain("Confirm send back");
    expect(actions).toContain("Confirm dismiss");
    expect(actions).toContain("Confirm rollback");
    expect(actions).toContain("label: \"Reject\"");
    expect(actions).toContain("Confirm reject");
    expect(actions).toContain("Publish conflict");
  });

  it("wires mutations only through the issue #101 API endpoints", () => {
    const client = read(`${featureDir}/client.ts`);
    expect(client).toContain("/api/approvals");
    expect(client).toContain("approvalActionPath");
    expect(client).toContain("credentials: \"same-origin\"");
    expect(client).toContain("cache: \"no-store\"");
    expect(client).toContain("method: \"POST\"");
    expect(client).toContain("apiMessageFrom");
    const actions = read(`${featureDir}/actions.ts`);
    expect(actions).toContain("/api/patches/");
    expect(actions).toContain("send-back");
    expect(actions).toContain("rollback");
    expect(actions).toContain("dismiss");
    expect(actions).toContain("approve");
    expect(actions).toContain("case \"reject\"");
    expect(actions).toContain("return \"rejected\"");
  });

  it("vendors Techa modal + kit components and records them in the UI ledger", () => {
    for (const file of [
      "apps/web/components/techa/app-ui/app-dialog/AppDialog2.tsx",
      "apps/web/components/techa/app-ui/app-dialog/AppDialog4.tsx",
      "apps/web/components/techa/kit.tsx",
    ]) {
      expect(existsSync(file), file).toBe(true);
    }
    expect(read("apps/web/components/techa/kit.tsx")).toContain("TDialog");
    expect(read("apps/web/components/techa/app-ui/app-dialog/AppDialog2.tsx")).toContain("@/components/techa/kit");
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("`dialog`");
    expect(ledger).toContain("`scroll-area`");
    expect(ledger).toContain("issue #106");
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/web/features/approvals/");
    expect(agents).toContain("ApprovalsPage");
    expect(agents).toContain("`dialog`");
    expect(agents).toContain("`scroll-area`");
  });

  it("links the failures queue header to the approvals queue", () => {
    const failuresPage = read(
      "apps/web/features/failures/list/failures-list-page.tsx",
    );
    expect(failuresPage).toContain("Approvals queue");
    expect(failuresPage).toContain("APPROVALS_PATH");
    expect(failuresPage).toContain("buttonClass");
    expect(failuresPage).toContain("next/link");
    expect(read(`${featureDir}/actions.ts`)).toContain(
      'APPROVALS_PATH = "/app/approvals"',
    );
  });

  it("gates approval actions on owner role and passed replay (issue #477)", () => {
    const actions = read(`${featureDir}/actions.ts`);
    expect(actions).toContain("APPROVAL_OWNER_ONLY_REASON");
    expect(actions).toContain("approvalReplayPassed");
    expect(actions).toContain("approvalActionDisabledReason");
    expect(actions).toContain("Only workspace owners can approve, roll back, send back, dismiss, or reject patches.");
    expect(actions).toContain("no replay has been recorded yet");
    expect(actions).toContain("the latest replay has not passed");
    const barrel = read(`${featureDir}/index.ts`);
    expect(barrel).toContain("APPROVAL_OWNER_ONLY_REASON");
    expect(barrel).toContain("approvalActionDisabledReason");
    expect(barrel).toContain("approvalReplayPassed");
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #477");
    expect(ledger).toContain("passed latest replay");
    const agents = read("AGENTS.md");
    expect(agents).toContain("owner-role and passed-replay disable reasons");
  });

  it("removes sent_back from the server queue membership set", () => {
    const api = read("apps/server/src/api/approvals.ts");
    const start = api.indexOf("const queueStatuses");
    expect(start).toBeGreaterThan(-1);
    const block = api.slice(start, api.indexOf("]);", start) + 3);
    expect(block).not.toContain("sent_back");
    expect(block).toContain("awaiting_approval");
    expect(api).toContain("/api/patches/:id/reject");
    expect(api).toContain("/api/approvals/:id/reject");
  });
});
