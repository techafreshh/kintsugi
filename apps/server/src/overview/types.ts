/**
 * Overview domain contracts (issue #412): tenant failure/replay/instance rows
 * loaded by the repository, dashboard aggregate shapes, query outcome, and the
 * service port. No SQL, HTTP, or framework imports.
 */
import type {
  ReportFailureRow,
  ReportReplayRow,
} from "../reports/types.js";

export interface OverviewFailureRow extends ReportFailureRow {
  instanceId: string | null;
  errorMessage: string | null;
  updatedAt: string;
}

export interface OverviewReplayRow extends ReportReplayRow {
  instanceId: string | null;
}

export interface OverviewInstance {
  id: string;
  label: string;
  status: string;
  healthStatus: string | null;
}

export interface OverviewCounters {
  failures24h: number;
  failures7d: number;
  fixReady: number;
  replayPassed: number;
  replayTotal: number;
  verified: number;
  mttrMinutes: number;
  mttrMs: number | null;
}

export interface OverviewTopWorkflow {
  workflowId: string;
  name: string;
  failures: number;
}

export interface OverviewFailureItem {
  id: string;
  instanceId: string | null;
  workflowId: string | null;
  workflowName: string | null;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OverviewData {
  generatedAt: string;
  instanceId: string | null;
  counters: OverviewCounters;
  topWorkflows: OverviewTopWorkflow[];
  recent: OverviewFailureItem[];
  inbox: OverviewFailureItem[];
  instances: OverviewInstance[];
}

export type OverviewQuery = Record<string, string | string[] | undefined>;

export type OverviewOutcome =
  | { ok: true; overview: OverviewData }
  | { ok: false; error: "invalid_request" };

export interface OverviewRepository {
  /** Loads every tenant-scoped failure row needed for dashboard counters. */
  loadFailures(tenantId: string): Promise<OverviewFailureRow[]>;
  /** Loads every tenant-scoped replay row with its failure instance id. */
  loadReplays(tenantId: string): Promise<OverviewReplayRow[]>;
  /** Loads every tenant instance for the overview switcher. */
  loadInstances(tenantId: string): Promise<OverviewInstance[]>;
}

export interface OverviewService {
  get(tenantId: string, query?: OverviewQuery): Promise<OverviewOutcome>;
}

export interface OverviewServiceOptions {
  repository: OverviewRepository;
  now?: () => Date | string | number;
}
