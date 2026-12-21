/**
 * Golden eval CLI: parses flags/env, runs the harness, prints one JSON line
 * per case plus an aggregate summary and human pass-rate line, and sets the
 * process exit code from the threshold gate.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runHarness } from "./harness.js";

export interface CliOptions {
  threshold?: number;
  datasetRoot?: string;
  help: boolean;
}

const USAGE = `Usage: npm run eval -- [options]

Options:
  --dataset <dir>     Dataset root (default: eval/dataset)
  --threshold <value> Pass-rate threshold: 0.9, 90, or 90% (default: manifest)
  --help              Show this help

Environment:
  KINTSUGI_EVAL_DATASET    Dataset root override
  KINTSUGI_EVAL_THRESHOLD  Threshold override`;

export function parseThreshold(value: string): number {
  const trimmed = value.trim();
  if (trimmed === "") throw new Error("threshold must not be empty");
  const isPercent = trimmed.endsWith("%");
  const numericText = isPercent ? trimmed.slice(0, -1).trim() : trimmed;
  const numeric = Number(numericText);
  if (!Number.isFinite(numeric)) {
    throw new Error(`invalid threshold ${JSON.stringify(value)}`);
  }
  let ratio: number;
  if (isPercent) {
    ratio = numeric / 100;
  } else if (numeric > 1) {
    if (!Number.isInteger(numeric) || numeric > 100) {
      throw new Error(`invalid threshold ${JSON.stringify(value)}`);
    }
    ratio = numeric / 100;
  } else {
    ratio = numeric;
  }
  if (!(ratio > 0 && ratio <= 1)) {
    throw new Error(`threshold must be in (0, 100%], got ${JSON.stringify(value)}`);
  }
  return ratio;
}

function requireValue(args: string[], index: number, flag: string): string {
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`missing value for ${flag}`);
  }
  return value;
}

export function parseArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): CliOptions {
  const options: CliOptions = { help: false };
  let thresholdText: string | undefined;
  let datasetText: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--threshold") {
      thresholdText = requireValue([...argv], index, arg);
      index += 1;
    } else if (arg.startsWith("--threshold=")) {
      thresholdText = arg.slice("--threshold=".length);
    } else if (arg === "--dataset") {
      datasetText = requireValue([...argv], index, arg);
      index += 1;
    } else if (arg.startsWith("--dataset=")) {
      datasetText = arg.slice("--dataset=".length);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  const envThreshold = env.KINTSUGI_EVAL_THRESHOLD?.trim();
  const envDataset = env.KINTSUGI_EVAL_DATASET?.trim();
  const resolvedThreshold =
    thresholdText ?? (envThreshold !== undefined && envThreshold !== "" ? envThreshold : undefined);
  if (resolvedThreshold !== undefined) {
    options.threshold = parseThreshold(resolvedThreshold);
  }
  const resolvedDataset =
    datasetText ?? (envDataset !== undefined && envDataset !== "" ? envDataset : undefined);
  if (resolvedDataset !== undefined) {
    options.datasetRoot = resolve(resolvedDataset);
  }
  return options;
}

export async function runCli(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const options = parseArgs(argv, env);
  if (options.help) {
    console.log(USAGE);
    return 0;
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
