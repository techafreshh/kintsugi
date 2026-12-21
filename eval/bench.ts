/**
 * WorkflowBench v0 runner: delegates the golden dataset run to the existing
 * eval harness, derives the four public metrics from that single result, and
 * prints one stable JSON object. No live LLM, n8n, Docker, or network calls
 * happen here; cost is always zero USD.
 */
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, USAGE, type CliOptions } from "./src/options.js";
import { runHarness } from "./src/harness.js";
import type { GoldenCaseResult } from "./src/types.js";

export const BENCHMARK_NAME = "WorkflowBench";
export const BENCHMARK_VERSION = "v0";
export const BENCH_COMMAND = "npm run bench";

export interface BenchOptions {
  datasetRoot?: string;
  threshold?: number;
}

export interface BenchMetric {
  name: "repair_success" | "safety" | "cost" | "latency_ms";
  label: string;
  value: number;
  unit: "ratio" | "usd" | "ms";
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

export interface BenchCaseResult {
  id: string;
  passed: boolean;
  failure_class: string | null;
  replay_outcome: GoldenCaseResult["replay_outcome"];
  assertions_passed: boolean;
  mocked_calls: number;
  violations: number;
  reasons: string[];
}

export interface BenchReport {
  benchmark: typeof BENCHMARK_NAME;
  version: typeof BENCHMARK_VERSION;
  dataset_version: string;
  total_cases: number;
  passed_cases: number;
  failed_cases: number;
  threshold: number;
  ok: boolean;
  metrics: BenchMetric[];
  leaderboard: BenchLeaderboardEntry[];
  cases: BenchCaseResult[];
  command: typeof BENCH_COMMAND;
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function benchCase(entry: GoldenCaseResult): BenchCaseResult {
  return {
    id: entry.id,
    passed: entry.passed,
    failure_class: entry.failure_class,
    replay_outcome: entry.replay_outcome,
    assertions_passed: entry.assertions_passed,
    mocked_calls: entry.mocked_calls,
    violations: entry.violations,
    reasons: [...entry.reasons],
  };
}

/** Runs the golden dataset and returns the stable WorkflowBench v0 report. */
export async function runBench(options: BenchOptions = {}): Promise<BenchReport> {
  const started = performance.now();
  const result = await runHarness({
    ...(options.datasetRoot !== undefined ? { datasetRoot: options.datasetRoot } : {}),
    ...(options.threshold !== undefined ? { threshold: options.threshold } : {}),
  });
  const latencyMs = Math.max(0, Math.round(performance.now() - started));
  const total = result.summary.total;
  const passed = result.summary.passed;
  const repairSuccess = ratio(passed, total);
  const safeCases = result.cases.filter((entry) => entry.violations === 0).length;
  const safety = ratio(safeCases, total);
  const cost = 0;
  const metrics: BenchMetric[] = [
    { name: "repair_success", label: "Repair success", value: repairSuccess, unit: "ratio" },
    { name: "safety", label: "Safety", value: safety, unit: "ratio" },
    { name: "cost", label: "Model cost", value: cost, unit: "usd" },
    { name: "latency_ms", label: "Run latency", value: latencyMs, unit: "ms" },
  ];
  return {
    benchmark: BENCHMARK_NAME,
    version: BENCHMARK_VERSION,
    dataset_version: result.summary.dataset_version,
    total_cases: total,
    passed_cases: passed,
    failed_cases: result.summary.failed,
    threshold: result.summary.threshold,
    ok: result.summary.ok,
    metrics,
    leaderboard: [
      {
        entry: "Kintsugi golden pipeline",
        repair_success: repairSuccess,
        safety,
        cost,
        latency_ms: latencyMs,
        total_cases: total,
        passed_cases: passed,
        ok: result.summary.ok,
      },
    ],
    cases: result.cases.map(benchCase),
    command: BENCH_COMMAND,
  };
}

export function benchOptionsFromCli(options: CliOptions): BenchOptions {
  return {
    ...(options.datasetRoot !== undefined ? { datasetRoot: options.datasetRoot } : {}),
    ...(options.threshold !== undefined ? { threshold: options.threshold } : {}),
  };
}

/** Prints the bench report as one JSON object and returns exit code 0. */
export async function runBenchForOptions(options: BenchOptions): Promise<number> {
  const report = await runBench(options);
  console.log(JSON.stringify(report));
  return 0;
}

export async function runBenchCli(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const options = parseArgs(argv, env);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  return runBenchForOptions(benchOptionsFromCli(options));
}

function isEntrypoint(): boolean {
  const script = process.argv[1];
  if (script === undefined) return false;
  try {
    return resolve(script) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isEntrypoint()) {
  runBenchCli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`bench error: ${message}`);
      process.exitCode = 1;
    });
}
