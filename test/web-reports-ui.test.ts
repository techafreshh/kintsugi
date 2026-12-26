import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static contracts for the reports routes, feature module boundaries,
 * approved coss primitives, required acceptance copy/states, server-only
 * aggregation, responsive classes, UI ledger, AGENTS map, and README docs
 * (issue #111).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const FEATURE_FILES = [
  "types.ts",
  "parse.ts",
  "format.ts",
  "client.ts",
  "reports-states.tsx",
  "reports-summary-cards.tsx",
  "reports-tables.tsx",
  "reports-page.tsx",
  "index.ts",
] as const;

describe("reports route and UI contracts", () => {
  const featureDir = "apps/web/features/reports";
  const appRoute = "apps/web/app/(app)/app/reports/page.tsx";
  const navRoute = "apps/web/app/(app)/reports/page.tsx";

  it("composes the reports feature through thin /app/reports and /reports routes", () => {
    for (const route of [appRoute, navRoute]) {
      expect(existsSync(route), route).toBe(true);
      const source = read(route);
      expect(source).toContain('from "@/features/reports"');
      expect(source).toContain("<ReportsPage />");
      expect(source).not.toContain("SectionPlaceholder");
      expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
      expect(source).not.toContain("/api/");
      expect(source.split("\n").length).toBeLessThanOrEqual(40);
    }
  });

  it("ships the reports feature modules under apps/web/features/reports", () => {
    for (const file of FEATURE_FILES) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const page = read(`${featureDir}/reports-page.tsx`);
    expect(page).toContain('"use client"');
    expect(page).toContain("fetchWeeklyReport");
    expect(page).toContain("fetchWeeklyCsv");
    expect(page).toContain("WEEKLY_CSV_FILENAME");
    expect(page).toContain("<ReportsLoadingState");
    expect(page).toContain("<ReportsErrorState");
    expect(page).toContain("<ReportsEmptyState");
    expect(page).toContain("<ReportsSummaryCards");
    expect(page).toContain("<TopWorkflowsTable");
    expect(page).toContain("<WeeklyBreakdownTable");
    expect(page).toContain("Download CSV");
    expect(page).toContain('disabled={state.status !== "ready" || downloading}');
    expect(page).toContain("Loading report…");
    expect(page).toContain("Preparing CSV…");
    expect(page).toContain("Report data unavailable.");
    expect(page).toContain("Could not download CSV");
    expect(page).toContain("min-w-0");
  });

  it("reuses Techa Analytics1, List1, and state components for KPI cards and tables", () => {
    const states = read(`${featureDir}/reports-states.tsx`);
    expect(states).toContain('from "@/components/techa/kit"');
    expect(states).toContain('from "@/components/techa/app-ui/empty-state/EmptyState1"');
    expect(states).toContain('from "@/components/techa/app-ui/empty-state/EmptyState4"');
    expect(states).toContain("TSkeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain("Retry");
    expect(states).toContain("Could not load weekly report");
    expect(states).toContain("min-w-0");

    const cards = read(`${featureDir}/reports-summary-cards.tsx`);
    expect(cards).toContain('from "@/components/techa/app-ui/analytics/Analytics1"');
    expect(cards).toContain("Analytics1");
    for (const label of ["Failures", "Fix rate", "MTTR", "Replay accuracy"]) {
      expect(cards, label).toContain(label);
    }
    const analytics = read("apps/web/components/techa/app-ui/analytics/Analytics1.tsx");
    expect(analytics).toContain("font-mono");
    expect(analytics).toContain("tabular-nums");
    expect(analytics).toContain("grid min-w-0");
    expect(analytics).toContain("sm:grid-cols-2");
    expect(analytics).toContain("lg:grid-cols-4");
    expect(analytics).toContain('aria-label="Weekly report summary"');

    const tables = read(`${featureDir}/reports-tables.tsx`);
    expect(tables).toContain('from "@/components/techa/app-ui/list/List1"');
    expect(tables).toContain("List1");
    expect(tables).toContain("Top recurring workflows");
    expect(tables).toContain("Weekly breakdown");
    for (const column of ["Week", "Failures", "Fix rate", "MTTR"]) {
      expect(tables, column).toContain(`"${column}"`);
    }
    expect(tables).toContain("formatRatePercent");
    expect(tables).toContain("formatMinutes");
    const list1 = read("apps/web/components/techa/app-ui/list/List1.tsx");
    expect(list1).toContain("TTable");
    expect(list1).toContain("min-w-0");
    expect(read("apps/web/components/techa/kit.tsx")).toContain("overflow-hidden");

    const format = read(`${featureDir}/format.ts`);
    expect(format).toContain("formatCount");
    expect(format).toContain("formatRatePercent");
    expect(format).toContain("formatMinutes");
  });

  it("wires the browser transport only through the reports API routes", () => {
    const client = read(`${featureDir}/client.ts`);
    expect(client).toContain("/api/reports/weekly");
    expect(client).toContain("/api/reports/weekly.csv");
    expect(client).toContain('credentials: "same-origin"');
    expect(client).toContain('cache: "no-store"');
    expect(client).toContain('method: "GET"');
    expect(client).toContain('"application/json"');
    expect(client).toContain('"text/csv"');
    expect(client).toContain("fetchWeeklyReport");
    expect(client).toContain("fetchWeeklyCsv");
    expect(client).toContain("kintsugi-weekly-report.csv");
  });

  it("never computes reports from failures or calls /api/failures in the browser", () => {
    for (const file of FEATURE_FILES) {
      const source = read(`${featureDir}/${file}`);
      expect(source, file).not.toContain("/api/failures");
      expect(source, file).not.toContain("node:crypto");
      expect(source, file).not.toContain("reduce(");
    }
    const page = read(`${featureDir}/reports-page.tsx`);
    expect(page).toContain("fetchWeeklyReport");
    expect(page).toContain("fetchWeeklyCsv");
    expect(page).toContain("report.failures");
    expect(page).not.toContain("failures.filter");
  });

  it("records the issue #111 reports screen in the UI ledger, AGENTS, README, and nav", () => {
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #111");
    expect(ledger).toContain("/app/reports");
    expect(ledger).toContain("`table`");
    expect(ledger).toContain("`card`");
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/server/src/reports/");
    expect(agents).toContain("apps/web/features/reports/");
    expect(agents).toContain("/app/reports");
    expect(agents).toContain("report-repository.ts");
    expect(agents).toContain("api/reports.ts");
    const readme = read("README.md");
    expect(readme).toContain("/api/reports/weekly");
    expect(readme).toContain("/api/reports/weekly.csv");
    expect(readme).toContain("week,failures,fix_rate,mttr_minutes");
    expect(readme).toContain("/app/reports");
    const nav = read("apps/web/features/shell/nav.ts");
    expect(nav).toContain('href: "/reports"');
    expect(nav).toContain('href === "/reports"');
    expect(nav).toContain('path === "/app/reports"');
  });
});
