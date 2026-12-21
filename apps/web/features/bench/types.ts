/**
 * View-model contracts for the public WorkflowBench v0 leaderboard screen
 * (issue #117). Values come from the committed runner snapshot; the browser
 * never executes the eval harness.
 */

export interface BenchMetric {
  name: string;
  label: string;
  value: number;
  unit: string;
}

export interface BenchLeaderboardEntry {
  entry: string;
  repair_success: number;
  safety: number;
  cost: number;
  latency_ms: number;
  total_cases: number;
  passed_cases: number;
  ok: boolean;
}

export interface BenchCase {
  id: string;
  passed: boolean;
  failureClass: string | null;
  replayOutcome: string;
  assertionsPassed: boolean;
  mockedCalls: number;
  violations: number;
  reasons: string[];
}

export interface BenchReport {
  benchmark: string;
  version: string;
  datasetVersion: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  threshold: number;
  ok: boolean;
  metrics: BenchMetric[];
  leaderboard: BenchLeaderboardEntry[];
  cases: BenchCase[];
  command: string;
}

export type BenchLoadErrorKind = "network" | "server" | "malformed";

export type FetchBenchReportResult =
  | { ok: true; report: BenchReport }
  | { ok: false; error: BenchLoadErrorKind; message: string };

export type BenchLoadState =
  | { status: "loading" }
  | { status: "ready"; report: BenchReport }
  | { status: "error"; message: string };
