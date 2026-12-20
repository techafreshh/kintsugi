#!/usr/bin/env node
/**
 * Thin standalone runner entrypoint (issue #99): dispatches `serve` (default
 * HTTP server), one-shot `run`, or flag-only CLI invocations. All protocol,
 * backend, and report behavior lives in domain modules.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { runCli } from "./cli.js";
import { startRunnerServer } from "./server.js";

export interface MainOptions {
  env?: NodeJS.ProcessEnv;
  argv?: string[];
}

export async function main(options: MainOptions = {}): Promise<number> {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  const first = argv[0] ?? "";
  const runFlagPresent = argv.some(
    (arg) =>
      arg === "--token" ||
      arg === "-t" ||
      arg.startsWith("--token=") ||
      arg === "--job" ||
      arg === "-j" ||
      arg.startsWith("--job=") ||
      arg === "--job-file" ||
      arg.startsWith("--job-file=") ||
      arg === "--token-file" ||
      arg.startsWith("--token-file=") ||
      arg === "--file" ||
      arg === "-f" ||
      arg.startsWith("--file=") ||
      arg === "--secret" ||
      arg.startsWith("--secret=") ||
      arg === "--token-secret" ||
      arg.startsWith("--token-secret="),
  );
  const runMode =
    ["run", "job", "replay", "execute"].includes(first) ||
    (first !== "serve" && first !== "server" && runFlagPresent);
  if (runMode) {
    const outcome = await runCli(argv, { env });
    return outcome.exitCode;
  }
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      "usage: kintsugi-runner [serve] | run --token <signed-token> [--job <json|file>]",
    );
    return 0;
  }
  let port: number | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg.startsWith("--port=")) {
      const value = Number(arg.slice("--port=".length));
      if (Number.isFinite(value)) port = value;
    } else if (arg === "--port") {
      const value = Number(argv[index + 1]);
      if (Number.isFinite(value)) port = value;
      index += 1;
    }
  }
  const running = await startRunnerServer({
    env,
    ...(port !== undefined ? { port } : {}),
  });
  console.log(`kintsugi runner listening on ${running.url}`);
  const shutdown = (): void => {
    void running.close().then(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  return 0;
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
  main().then(
    (code) => {
      if (code !== 0) process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
