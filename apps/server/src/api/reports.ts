/**
 * Reports HTTP routes (issue #111): authenticated tenant-scoped weekly
 * report JSON and CSV download. Handlers only require a session, delegate
 * calculations to the reports domain service, and shape responses.
 */
import type { Context, Hono } from "hono";
import type { AuthContext } from "../auth/service.js";
import type {
  ReportsService,
  WeeklyReport,
  WeeklyReportBucket,
  WeeklyTopWorkflow,
} from "../reports/index.js";
import type { AppEnv } from "./types.js";

function requireAuth(c: Context<AppEnv>): AuthContext | null {
  const auth = c.get("auth") as AuthContext | undefined;
  return auth === undefined || auth === null ? null : auth;
}

function percentFromRate(rate: number): number {
  if (!Number.isFinite(rate)) return 0;
  return Math.round(rate * 10_000) / 100;
}

function serializeTopWorkflow(
  workflow: WeeklyTopWorkflow,
): Record<string, unknown> {
  return {
    workflow_id: workflow.workflowId,
    workflowId: workflow.workflowId,
    name: workflow.name,
    failures: workflow.failures,
    count: workflow.failures,
  };
}

function serializeBucket(
  bucket: WeeklyReportBucket,
): Record<string, unknown> {
  return {
    week: bucket.week,
    week_start: bucket.weekStart,
    weekStart: bucket.weekStart,
    failures: bucket.failures,
    fixed_failures: bucket.fixed,
    fixed: bucket.fixed,
    fix_rate: bucket.fixRate,
    fix_rate_percent: percentFromRate(bucket.fixRate),
    mttr_minutes: bucket.mttrMinutes,
    mttr_ms: bucket.mttrMs,
    mttrMinutes: bucket.mttrMinutes,
  };
}

export function serializeWeeklyReport(
  report: WeeklyReport,
): Record<string, unknown> {
  return {
    ok: true,
    week: report.week,
    week_start: report.weekStart,
    weekStart: report.weekStart,
    failures: report.failures,
    total_failures: report.failures,
    fixed_failures: report.fixed,
    fixed: report.fixed,
    fix_rate: report.fixRate,
    fix_rate_percent: percentFromRate(report.fixRate),
    mttr_minutes: report.mttrMinutes,
    mttr_ms: report.mttrMs,
    replay_accuracy: report.replayAccuracy,
    replay_accuracy_percent: percentFromRate(report.replayAccuracy),
    replay_passed: report.replayPassed,
    replay_total: report.replayTotal,
    top_workflows: report.topWorkflows.map(serializeTopWorkflow),
    weeks: report.weeks.map(serializeBucket),
  };
}

export function registerReportRoutes(
  app: Hono<AppEnv>,
  reports: ReportsService,
): void {
  app.get("/api/reports/weekly", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const report = await reports.weekly(auth.tenantId);
    return c.json(serializeWeeklyReport(report), 200);
  });

  app.get("/api/reports/weekly.csv", async (c) => {
    const auth = requireAuth(c);
    if (auth === null) return c.json({ error: "unauthorized" }, 401);
    const csv = await reports.weeklyCsv(auth.tenantId);
    c.header("Content-Type", "text/csv");
    c.header(
      "Content-Disposition",
      'attachment; filename="weekly-report.csv"',
    );
    c.header("Cache-Control", "no-store");
    return c.body(csv, 200);
  });
}
