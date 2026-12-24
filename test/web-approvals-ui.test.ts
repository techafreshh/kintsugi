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

  it("reuses approved coss primitives across row, states, summary, and dialog", () => {
    const row = read(`${featureDir}/approval-row.tsx`);
    expect(row).toContain('from "@/components/ui/card"');
    expect(row).toContain('from "@/components/ui/badge"');
    expect(row).toContain('from "@/components/ui/button"');
    expect(row).toContain('from "@/components/ui/alert"');
    expect(row).toContain("<Card");
    expect(row).toContain("<Badge");
    expect(row).toContain("<Button");
    expect(row).toContain("<Alert");
    expect(row).toContain("<AlertTitle>");
    expect(row).toContain("<AlertDescription>");
    expect(row).toContain("failureDetailPath");
    expect(row).toContain("<Link");
    expect(row).toContain("formatTimestamp");
    expect(row).toContain("ApprovalDiffSummary");
    expect(row).toContain("ApprovalReview");
    expect(row).toContain("disabled={anyPending || disabledReason !== null}");
    expect(row).toContain("approvalActionDisabledReason");
    expect(row).toContain('data-slot="approval-action-reason"');
    expect(row).toContain("text-muted-foreground");
    expect(row).toContain("text-pretty");
    expect(row).toContain("role: string | null");
    expect(row).toContain("aria-live=\"polite\"");
    expect(row).toContain("No further approval actions are available.");
    expect(row).toContain("flex-col gap-2 sm:flex-row");
    expect(row).toContain("w-full sm:w-auto");
    expect(row).toContain("min-w-0");
    expect(row).toContain("selected?: boolean");
    expect(row).toContain('data-state={selected ? "selected" : undefined}');
    expect(row).toContain("@/lib/utils");

    const summary = read(`${featureDir}/approval-diff-summary.tsx`);
    expect(summary).toContain("<Badge");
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
    expect(states).toContain("<Skeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain("<Badge");
    expect(states).toContain('variant="secondary"');
    expect(states).toContain("<Alert");
    expect(states).toContain('variant="error"');
    expect(states).toContain("Retry");
    expect(states).toContain("Could not load approvals");
  });

  it("uses the vendored coss Dialog for confirmation with pending guards", () => {
    const dialog = read(`${featureDir}/confirm-dialog.tsx`);
    expect(dialog).toContain('from "@/components/ui/dialog"');
    expect(dialog).toContain("<Dialog");
    expect(dialog).toContain("<DialogContent");
    expect(dialog).toContain("<DialogTitle");
    expect(dialog).toContain("<DialogDescription");
    expect(dialog).toContain("<DialogFooter");
    expect(dialog).toContain("approvalActionCopy");
    expect(dialog).toContain("details.cancel()");
    expect(dialog).toContain("loading={pending}");
    expect(dialog).toContain("disabled={pending}");
    expect(dialog).toContain("Cancel");
    expect(dialog).toContain("confirmLabel");
    expect(dialog).not.toContain("window.confirm");
    const actions = read(`${featureDir}/actions.ts`);
    expect(actions).toContain("Approve & publish");
    expect(actions).toContain("Confirm approve & publish");
    expect(actions).toContain("Confirm send back");
    expect(actions).toContain("Confirm dismiss");
    expect(actions).toContain("Confirm rollback");
    expect(actions).toContain("label: \"Send back\"");
    expect(actions).toContain("Send this patch back for changes?");
    expect(actions).not.toContain("action: \"reject\"");
    expect(actions).not.toContain("label: \"Reject\"");
    expect(actions).not.toContain("Confirm reject");
    expect(actions).not.toContain("Reject this patch?");
    expect(actions).toContain("Publish conflict");
    const types = read(`${featureDir}/types.ts`);
    expect(types).not.toContain('| "reject"');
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
    expect(actions).not.toContain("case \"reject\"");
    expect(actions).toContain("return \"sent_back\"");
    const awaitingList = actions.slice(
      actions.indexOf("const AWAITING_ACTIONS"),
      actions.indexOf("const ROLLBACK_ACTIONS"),
    );
    expect(awaitingList).toContain('"approve"');
    expect(awaitingList).toContain('"send_back"');
    expect(awaitingList).toContain('"dismiss"');
    expect(awaitingList).not.toContain('"reject"');
    expect(client).toContain("APPROVAL_OWNER_ONLY_REASON");
    expect(client).not.toContain("approve, reject");
  });

  it("vendors coss dialog + scroll-area and records them in the UI ledger", () => {
    for (const primitive of ["dialog", "scroll-area"]) {
      const file = `apps/web/components/ui/${primitive}.tsx`;
      expect(existsSync(file), file).toBe(true);
      const source = read(file);
      expect(source).toContain("@/lib/utils");
      expect(source).not.toContain("@/registry/default");
    }
    expect(read("apps/web/components/ui/dialog.tsx")).toContain(
      "@/components/ui/button",
    );
    expect(read("apps/web/components/ui/dialog.tsx")).toContain(
      "@/components/ui/scroll-area",
    );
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

  it("renders patch lifecycle status through the shared patch status helpers (issue #511)", () => {
    const row = read(`${featureDir}/approval-row.tsx`);
    expect(row).toContain("patchStatusBadgeVariant");
    expect(row).toContain("patchStatusLabel");
    expect(row).toContain("variant={patchStatusBadgeVariant(item.status)}");
    expect(row).toContain("{patchStatusLabel(item.status)}");
    expect(row).not.toContain("statusBadgeVariant(item.status)");
    expect(row).not.toContain("statusLabel(item.status)");

    const format = read(`${featureDir}/format.ts`);
    expect(format).toContain('from "@/features/failures/patch-status"');
    expect(format).toContain("normalizePatchStatusKey");
    expect(format).toContain("patchStatusBadgeVariant");
    expect(format).toContain("patchStatusLabel");

    const barrel = read(`${featureDir}/index.ts`);
    expect(barrel).toContain("normalizePatchStatusKey");
    expect(barrel).toContain("patchStatusBadgeVariant");
    expect(barrel).toContain("patchStatusLabel");

    const patchStatus = read("apps/web/features/failures/patch-status.ts");
    expect(patchStatus).toContain('from "@/features/failures/list/status"');
    expect(patchStatus).toContain("patched: \"patch_ready\"");
    expect(patchStatus).toContain("flagged: \"awaiting_approval\"");
    expect(patchStatus).toContain("rejected");
    expect(patchStatus).toContain('return "secondary"');

    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #511");
    const agents = read("AGENTS.md");
    expect(agents).toContain("patch-status.ts");
  });

  it("links the failures queue header to the approvals queue", () => {
    const failuresPage = read(
      "apps/web/features/failures/list/failures-list-page.tsx",
    );
    expect(failuresPage).toContain("Approvals queue");
    expect(failuresPage).toContain("APPROVALS_PATH");
    expect(failuresPage).toContain("buttonVariants");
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
    expect(actions).toContain("Only workspace owners can approve, roll back, send back, or dismiss patches.");
    expect(actions).not.toContain("dismiss, or reject");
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

  it("exposes one send-back queue action and no duplicate reject action (issue #520)", () => {
    const actions = read(`${featureDir}/actions.ts`);
    const awaitingList = actions.slice(
      actions.indexOf("const AWAITING_ACTIONS"),
      actions.indexOf("const ROLLBACK_ACTIONS"),
    );
    expect(awaitingList).toContain('"approve"');
    expect(awaitingList).toContain('"send_back"');
    expect(awaitingList).toContain('"dismiss"');
    expect(awaitingList).not.toContain('"reject"');
    expect(actions).not.toContain('case "reject"');
    expect(actions).not.toContain('action: "reject"');
    expect(actions).not.toContain('label: "Reject"');
    expect(actions).toContain('label: "Send back"');
    expect(actions).toContain('confirmLabel: "Confirm send back"');
    expect(actions).not.toMatch(/\/reject\b/);

    const types = read(`${featureDir}/types.ts`);
    expect(types).not.toMatch(/\|\s*"reject"/);
    expect(types).toContain('| "send_back"');

    const row = read(`${featureDir}/approval-row.tsx`);
    expect(row).toContain("availableActionsForStatus(item.status)");
    expect(row).not.toContain("Reject");

    const policy = read("apps/web/features/settings/policy-card.tsx");
    expect(policy).toContain("approve, send back, or dismiss");
    expect(policy).not.toContain("dismiss, or reject");

    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #520");

    const api = read("apps/server/src/api/approvals.ts");
    expect(api).toContain("/api/patches/:id/reject");
    expect(api).toContain("/api/approvals/:id/reject");
  });
});
