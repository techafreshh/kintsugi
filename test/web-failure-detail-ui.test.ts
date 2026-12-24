import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static contracts for the failure detail route, feature module boundaries,
 * approved coss primitives, copy, UI ledger, and AGENTS.md map (issue #105).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

describe("failure detail route and UI contracts", () => {
  const featureDir = "apps/web/features/failures/detail";
  const route = "apps/web/app/(app)/app/failures/[id]/page.tsx";
  const approvalsRoute = "apps/web/app/(app)/app/approvals/page.tsx";

  it("keeps the detail route a thin static-param composition", () => {
    expect(existsSync(route)).toBe(true);
    const source = read(route);
    expect(source).toContain('from "@/features/failures/detail"');
    expect(source).toContain("<FailureDetailPage />");
    expect(source).toContain("generateStaticParams");
    expect(source).toContain('id: "unknown"');
    expect(source).not.toContain("dynamicParams");
    expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("composes the approvals feature through a thin route", () => {
    expect(existsSync(approvalsRoute)).toBe(true);
    const source = read(approvalsRoute);
    expect(source).toContain("ApprovalsPage");
    expect(source).not.toContain("SectionPlaceholder");
    expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
    expect(source).not.toContain("/api/approvals");
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("ships the detail feature modules under apps/web/features/failures/detail", () => {
    for (const file of [
      "types.ts",
      "paths.ts",
      "parse.ts",
      "parse-values.ts",
      "parse-diagnosis.ts",
      "parse-patch.ts",
      "parse-replay.ts",
      "client.ts",
      "format.ts",
      "detail-meta.tsx",
      "detail-states.tsx",
      "detail-header.tsx",
      "timeline-card.tsx",
      "diagnosis-card.tsx",
      "patch-card.tsx",
      "patch-diff.tsx",
      "review-actions.ts",
      "replay-card.tsx",
      "failure-detail-page.tsx",
      "index.ts",
    ]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const page = read(`${featureDir}/failure-detail-page.tsx`);
    expect(page).toContain("usePathname");
    expect(page).toContain("parseFailureIdFromPath");
    expect(page).toContain("fetchFailureDetail");
    expect(page).toContain("<FailureDetailLoadingState");
    expect(page).toContain("<FailureNotFoundState");
    expect(page).toContain("<FailureDetailErrorState");
    expect(page).toContain("<FailureDetailHeader");
    expect(page).toContain("<TimelineCard");
    expect(page).toContain("<DiagnosisCard");
    expect(page).toContain("<PatchCard");
    expect(page).toContain("<ReplayCard");
  });

  it("renders required copy with approved coss primitives across detail states and sections", () => {
    const states = read(`${featureDir}/detail-states.tsx`);
    expect(states).toContain("Failure not found");
    expect(states).toContain("Loading…");
    expect(states).toContain("<Skeleton");
    expect(states).toContain("Could not load failure");
    expect(states).toContain('<Alert variant="error"');
    expect(states).toContain("Retry");
    expect(states).toContain("<Badge");

    const header = read(`${featureDir}/detail-header.tsx`);
    expect(header).toContain("<Badge");
    expect(header).toContain("<Button");
    expect(header).toContain("disabled");
    expect(header).toContain("buttonVariants");
    expect(header).toContain("approvalReviewLink");
    expect(header).toContain("Review in approvals");
    expect(header).toContain("reviewLink.available");
    expect(header).toContain("reviewLink.reason");
    expect(header).toContain("Back to failures");
    expect(header).toContain("Instance");
    expect(header).toContain("Workflow");
    expect(header).toContain("Execution");
    expect(header).toContain("Verified");

    const timeline = read(`${featureDir}/timeline-card.tsx`);
    expect(timeline).toContain("<Table");
    expect(timeline).toContain("<Badge");
    expect(timeline).toContain("Execution timeline");
    expect(timeline).toContain("No timeline was captured");

    const diagnosis = read(`${featureDir}/diagnosis-card.tsx`);
    expect(diagnosis).toContain("<Badge");
    expect(diagnosis).toContain("Diagnosis");
    expect(diagnosis).toContain("Evidence");
    expect(diagnosis).toContain("Node");
    expect(diagnosis).toContain("Path");
    expect(diagnosis).toContain("Quote");
    expect(diagnosis).toContain("Patch refused");
    expect(diagnosis).toContain("No diagnosis yet");

    const patch = read(`${featureDir}/patch-card.tsx`);
    expect(patch).toContain("patchStatusBadgeVariant");
    expect(patch).toContain("patchStatusLabel");
    expect(patch).toContain(
      "variant={patchStatusBadgeVariant(patch.status)}",
    );
    expect(patch).toContain("{patchStatusLabel(patch.status)}");
    expect(patch).not.toContain("statusBadgeVariant(patch.status)");
    expect(patch).not.toContain("statusLabel(patch.status)");
    expect(patch).toContain("<Tabs");
    expect(patch).toContain("<TabsList");
    expect(patch).toContain("<TabsTab");
    expect(patch).toContain("<TabsPanel");
    expect(patch).toContain("<Badge");
    expect(patch).toContain("Risk");
    expect(patch).toContain("PatchDiffBody");
    expect(patch).toContain("No patch has been planned");
    const patchDiff = read(`${featureDir}/patch-diff.tsx`);
    expect(patchDiff).toContain("<Table");
    expect(patchDiff).toContain("Before");
    expect(patchDiff).toContain("After");
    expect(patchDiff).toContain("PatchDiffBody");

    const replay = read(`${featureDir}/replay-card.tsx`);
    expect(replay).toContain("<Tabs");
    expect(replay).toContain("<TabsList");
    expect(replay).toContain("<TabsTab");
    expect(replay).toContain("<TabsPanel");
    expect(replay).toContain("<Table");
    expect(replay).toContain("Replay report");
    expect(replay).toContain("Mocked calls");
    expect(replay).toContain("Violations");
    expect(replay).toContain("Assertions");
    expect(replay).toContain("No replay has been recorded");
    expect(replay).toContain("showReplayStatusBadge");
    expect(replay).toContain("isTerminalReplayOutcome");
    expect(replay).toContain("replayCountLabel");
    expect(replay).not.toContain("replays.length} replays");
    expect(replay).toContain("Assertions stay pending");
    expect(replay).toContain('variant="secondary"');
    expect(replay).toContain("pending");

    const format = read(`${featureDir}/format.ts`);
    expect(format).toContain("isTerminalReplayOutcome");
    expect(format).toContain("showReplayStatusBadge");
    expect(format).toContain('"passed"');
    expect(format).toContain('"failed"');
    expect(format).toContain('"low"');
    expect(format).toContain('"medium"');
    expect(format).toContain('"high"');
  });

  it("vendors coss tabs + segmented-control and records them in the UI ledger", () => {
    for (const primitive of ["tabs", "segmented-control"]) {
      const file = `apps/web/components/ui/${primitive}.tsx`;
      expect(existsSync(file), file).toBe(true);
      const source = read(file);
      expect(source).toContain("@/lib/utils");
      expect(source).not.toContain("@/registry/default");
    }
    expect(read("apps/web/components/ui/tabs.tsx")).toContain(
      "@/components/ui/segmented-control",
    );
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("`tabs`");
    expect(ledger).toContain("`segmented-control`");
    expect(ledger).toContain("issue #105");
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/web/features/failures/detail/");
    expect(agents).toContain("/app/failures/[id]");
    expect(agents).toContain("/app/approvals");
    expect(agents).toContain("static-routes.ts");
  });
});
