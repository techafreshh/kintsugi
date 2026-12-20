/** Public barrel for the reports feature (issue #111). */

export { ReportsPage } from "./reports-page";
export {
  fetchWeeklyCsv,
  fetchWeeklyReport,
  WEEKLY_CSV_API_PATH,
  WEEKLY_CSV_FILENAME,
  WEEKLY_REPORT_API_PATH,
} from "./client";
export {
  formatCount,
  formatFailuresDetail,
  formatMinutes,
  formatRatePercent,
  formatReplayDetail,
  formatWeekLabel,
  formatWeekStart,
} from "./format";
export {
  apiMessageFrom,
  parseWeeklyReportPayload,
} from "./parse";
export type {
  FetchWeeklyCsvResult,
  FetchWeeklyReportResult,
  ReportsLoadErrorKind,
  ReportsLoadState,
  WeeklyBucket,
  WeeklyReportSummary,
  WeeklyTopWorkflow,
} from "./types";
