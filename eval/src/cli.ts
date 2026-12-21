/**
 * Golden eval CLI: parses flags/env, runs the harness, prints one JSON line
 * per case plus an aggregate summary and human pass-rate line, and sets the
 * process exit code from the threshold gate. With `--bench` it delegates to
 * the WorkflowBench v0 JSON report instead.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { benchOptionsFromCli, runBenchForOptions } from "../bench.js";
import { runHarness } from "./harness.js";
import {
  parseArgs,
  parseThreshold,
  USAGE,
  type CliOptions,
} from "./options.js";

export { parseArgs, parseThreshold, USAGE };
export type { CliOptions };

export async function runCli(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const options = parseArgs(argv, env);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  if (options.bench) {
    return runBenchForOptions(benchOptionsFromCli(options));
  }
  const result = await runHarness({
    ...(options.datasetRoot !== undefined ? { datasetRoot: options.datasetRoot } : {}),
    ...(options.threshold !== undefined ? { threshold: options.threshold } : {}),
  });
  for (const caseResult of result.cases) {
    console.log(JSON.stringify({ ...caseResult, type: "case" }));
  }
  const summary = result.summary;
  console.log(JSON.stringify(summary));
  console.log(
    `Pass rate: ${summary.passed}/${summary.total} (${summary.pass_rate_percent}%) threshold=${Math.round(summary.threshold * 100)}% ${summary.ok ? "PASS" : "FAIL"}`,
  );
  return summary.ok ? 0 : 1;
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
  runCli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`eval error: ${message}`);
      process.exitCode = 1;
    });
}
