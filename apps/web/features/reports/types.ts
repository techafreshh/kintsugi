/**
 * View-model contracts for the reports screen (issue #111). Values are
 * normalized from the server weekly report API; the browser never computes
 * report aggregates from raw failures.
 */

export interface WeeklyTopWorkflow {
  workflowId: string;
  name: string;
  failures: number;
}

export interface WeeklyBucket {
  week: string;
  weekStart: string | null;
  failures: number;
  fixed: number;
  fixRate: number;
  fixRatePercent: number;
  mttrMinutes: number;
}

export interface WeeklyReportSummary {
  week: string;
  weekStart: string | null;
  failures: number;
  fixed: number;
  fixRate: number;
  fixRatePercent: number;
  mttrMinutes: number;
  mttrMs: number | null;
  replayAccuracy: number;
  replayAccuracyPercent: number;
  replayPassed: number;
  replayTotal: number;
  topWorkflows: WeeklyTopWorkflow[];
  weeks: WeeklyBucket[];
}

export type ReportsLoadErrorKind =
  | "network"
  | "unauthorized"
  | "forbidden"
  | "server"
  | "malformed";

export type FetchWeeklyReportResult =
  | { ok: true; report: WeeklyReportSummary }
  | { ok: false; error: ReportsLoadErrorKind; message: string };

export type FetchWeeklyCsvResult =
  | { ok: true; csv: string }
  | { ok: false; error: ReportsLoadErrorKind; message: string };

export type ReportsLoadState =
  | { status: "loading" }
  | { status: "ready"; report: WeeklyReportSummary }
  | { status: "error"; message: string };
