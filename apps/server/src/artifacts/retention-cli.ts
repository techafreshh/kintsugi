/**
 * `npm run retention` entrypoint: runs one artifact retention pass and prints
 * one compact JSON result line; exits non-zero on failure.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseRetentionDays } from "./config.js";
import { runRetention, type RetentionOptions, type RetentionResult } from "./retention.js";

export interface ParsedRetentionArgs {
  days?: number;
  root?: string;
}

export function parseRetentionArgs(argv: string[]): ParsedRetentionArgs {
  const parsed: ParsedRetentionArgs = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg === "--days" || arg.startsWith("--days=")) {
      const raw = arg === "--days" ? argv[index + 1] : arg.slice("--days=".length);
      if (arg === "--days") index += 1;
      const days = parseRetentionDays(raw);
      if (days === undefined) throw new Error(`invalid --days value: ${raw ?? ""}`);
      parsed.days = days;
      continue;
    }
    if (arg === "--root" || arg === "--dir" || arg.startsWith("--root=") || arg.startsWith("--dir=")) {
      const isInline = arg.includes("=");
      const raw = isInline ? arg.slice(arg.indexOf("=") + 1) : argv[index + 1];
      if (!isInline) index += 1;
      if (typeof raw !== "string" || raw.trim() === "") {
        throw new Error(`missing value for ${arg.split("=")[0]}`);
      }
      parsed.root = raw.trim();
    }
  }
  return parsed;
}

/** CLI main; returns the retention result after printing it as one JSON line. */
export function main(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): RetentionResult {
  const args = parseRetentionArgs(argv);
  const options: RetentionOptions = { env };
  if (args.days !== undefined) options.days = args.days;
  if (args.root !== undefined) options.root = args.root;
  const result = runRetention(options);
  console.log(JSON.stringify(result));
  return result;
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  try {
    main();
  } catch (error: unknown) {
    console.error(`retention failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
