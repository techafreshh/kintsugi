/**
 * Reports domain contracts (issue #111): tenant failure/replay rows loaded
 * by the repository, weekly aggregate shapes, and the service port. No SQL,
 * HTTP, or framework imports.
 */

export interface ReportFailureRow {
  id: string;
  workflowId: string | null;
  workflowName: string | null;
  status: string;
  createdAt: string;
  /** Effective MTTR in milliseconds (failure value, else patch fallback). */
  mttrMs: number | null;
}

export interface ReportReplayRow {
  id: string;
  status: string;
  outcome: string | null;
  createdAt: string;
}

export interface WeeklyTopWorkflow {
  workflowId: string;
  name: string;
  failures: number;
}

export interface WeeklyReportBucket {
  week: string;
  weekStart: string;
  failures: number;
  fixed: number;
  fixRate: number;
  mttrMinutes: number;
  mttrMs: number | null;
}

export interface WeeklyReport {
  week: string;
  weekStart: string;
  failures: number;
  fixed: number;
  fixRate: number;
  mttrMinutes: number;
  mttrMs: number | null;
  replayAccuracy: number;
  replayPassed: number;
  replayTotal: number;
  topWorkflows: WeeklyTopWorkflow[];
  weeks: WeeklyReportBucket[];
}

export interface ReportsRepository {
  /** Loads every tenant-scoped failure row needed for aggregation. */
  loadFailures(tenantId: string): Promise<ReportFailureRow[]>;
  /** Loads every tenant-scoped replay row needed for accuracy. */
  loadReplays(tenantId: string): Promise<ReportReplayRow[]>;
}

export interface ReportsService {
  weekly(tenantId: string): Promise<WeeklyReport>;
  weeklyCsv(tenantId: string): Promise<string>;
}

export interface ReportsServiceOptions {
  repository: ReportsRepository;
  now?: () => Date | string;
}
