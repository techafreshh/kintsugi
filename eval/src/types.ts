/**
 * Golden eval contracts: versioned dataset manifest, case fixture, expected
 * outcome fields, per-case results, and aggregate harness summary.
 */
import type { TimelineNode } from "../../apps/server/src/pipeline/index.js";
import type { ReplayOutcome } from "../../apps/server/src/replay/index.js";

export interface DatasetManifest {
  version: string;
  threshold: number;
  description?: string;
}

export interface GoldenCaseLlmConfig {
  scenario?: string;
}

export interface GoldenCaseFixture {
  workflow: Record<string, unknown>;
  rules?: Record<string, unknown>;
  execution?: unknown;
  timeline?: TimelineNode[] | unknown[];
  payload?: unknown;
  errorMessage?: string | null;
  failingNode?: string | null;
  cassette?: unknown[];
  [key: string]: unknown;
}

export interface GoldenCaseExpected {
  failure_class: string;
  patch_valid: boolean;
  allowed_patch_ops: string[];
  replay_outcome: ReplayOutcome;
  assertions_passed: boolean;
}

export interface GoldenCase {
  version?: string;
  id: string;
  title?: string;
  fixture: GoldenCaseFixture;
  expected: GoldenCaseExpected;
  replay_assertions: unknown[];
  llm?: GoldenCaseLlmConfig;
}

export interface LoadedDataset {
  root: string;
  versionDir: string;
  manifest: DatasetManifest;
  cases: GoldenCase[];
}

export interface GoldenCaseResult {
  type: "case";
  id: string;
  passed: boolean;
  failure_class: string | null;
  patch_valid: boolean;
  patch_ops: string[];
  replay_outcome: ReplayOutcome | "error";
  assertions_passed: boolean;
  assertions_passed_count: number;
  assertions_total: number;
  llm_used: boolean;
  llm_accepted: boolean;
  mocked_calls: number;
  violations: number;
  reasons: string[];
  error: string | null;
}

export interface EvalSummary {
  type: "summary";
  dataset_version: string;
  total: number;
  passed: number;
  failed: number;
  pass_rate: number;
  pass_rate_percent: number;
  threshold: number;
  ok: boolean;
}

export interface HarnessResult {
  manifest: DatasetManifest;
  threshold: number;
  cases: GoldenCaseResult[];
  summary: EvalSummary;
}
