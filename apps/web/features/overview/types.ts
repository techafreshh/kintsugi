/**
 * View-model contracts for the overview screen (issue #412). Values are
 * normalized from the server overview API; the browser never computes
 * counters or aggregates from raw failures.
 */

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
  createdAt: string | null;
  updatedAt: string | null;
}

export interface OverviewInstance {
  id: string;
  label: string;
  status: string;
  healthStatus: string | null;
}

export interface OverviewData {
  generatedAt: string | null;
  instanceId: string | null;
  counters: OverviewCounters;
  topWorkflows: OverviewTopWorkflow[];
  recent: OverviewFailureItem[];
  inbox: OverviewFailureItem[];
  instances: OverviewInstance[];
}

export type OverviewLoadErrorKind =
  | "network"
  | "unauthorized"
  | "forbidden"
  | "invalid"
  | "server"
  | "malformed";

export type FetchOverviewResult =
  | { ok: true; overview: OverviewData }
  | { ok: false; error: OverviewLoadErrorKind; message: string };

export type OverviewLoadState =
  | { status: "loading" }
  | { status: "ready"; overview: OverviewData }
  | { status: "error"; message: string };
