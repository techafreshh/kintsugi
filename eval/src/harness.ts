/**
 * Golden eval harness: loads the versioned dataset, runs each case
 * sequentially, and aggregates pass rate against the threshold gate.
 */
import { loadDataset } from "./dataset.js";
import { evaluateCase } from "./case.js";
import type { EvalSummary, HarnessResult } from "./types.js";

export interface RunHarnessOptions {
  datasetRoot?: string;
  threshold?: number;
}

export async function runHarness(options: RunHarnessOptions = {}): Promise<HarnessResult> {
  const dataset = loadDataset(options.datasetRoot);
  const threshold = options.threshold ?? dataset.manifest.threshold;
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
    throw new Error(`threshold must be a finite number in (0, 1], got ${String(threshold)}`);
  }
  const cases = [];
  for (const caseDef of dataset.cases) {
    cases.push(await evaluateCase(caseDef));
  }
  const total = cases.length;
  const passed = cases.filter((entry) => entry.passed).length;
  const failed = total - passed;
  const passRate = total > 0 ? passed / total : 0;
  const summary: EvalSummary = {
    type: "summary",
    dataset_version: dataset.manifest.version,
    total,
    passed,
    failed,
    pass_rate: passRate,
    pass_rate_percent: Math.round(passRate * 10000) / 100,
    threshold,
    ok: total > 0 && passRate >= threshold,
  };
  return {
    manifest: dataset.manifest,
    threshold,
    cases,
    summary,
  };
}
