import { resolve as resolvePath } from "node:path";

/**
 * Shared golden-eval CLI option parsing: threshold/dataset flags, env
 * precedence, `--bench`, and help text. Used by `eval/src/cli.ts` and the
 * WorkflowBench runner in `eval/bench.ts`.
 */
export interface CliOptions {
  threshold?: number;
  datasetRoot?: string;
  bench: boolean;
  help: boolean;
}

export const USAGE = `Usage: npm run eval -- [options]
       npm run bench -- [options]

Options:
  --dataset <dir>     Dataset root (default: eval/dataset)
  --threshold <value> Pass-rate threshold: 0.9, 90, or 90% (default: manifest)
  --bench             Print the WorkflowBench v0 JSON summary (same as npm run bench)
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

function requireValue(args: readonly string[], index: number, flag: string): string {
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
  const options: CliOptions = { bench: false, help: false };
  let thresholdText: string | undefined;
  let datasetText: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--bench") {
      options.bench = true;
    } else if (arg === "--threshold") {
      thresholdText = requireValue(argv, index, arg);
      index += 1;
    } else if (arg.startsWith("--threshold=")) {
      thresholdText = arg.slice("--threshold=".length);
    } else if (arg === "--dataset") {
      datasetText = requireValue(argv, index, arg);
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
    options.datasetRoot = resolvePath(resolvedDataset);
  }
  return options;
}

