/**
 * One-shot runner CLI (issue #99): `run` reads a signed token and optional
 * job body from flags/stdin, verifies auth before touching any backend,
 * prints one compact JSON report, and exits 0 once a report is produced.
 */
import { readFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  loadRunnerConfig,
  normalizeRunnerBackend,
  type RunnerConfig,
} from "./config.js";
import { normalizeRunnerJob } from "./job.js";
import { createRunner, type Runner } from "./runner.js";
import { verifyRunnerJobToken } from "./token.js";

type UnknownRecord = Record<string, unknown>;

export interface CliIo {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  stdin?: () => Promise<string>;
  env?: NodeJS.ProcessEnv;
  runner?: Runner;
}

export interface CliOutcome {
  exitCode: number;
  report?: UnknownRecord;
  error?: UnknownRecord;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseJsonText(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function tokenLooksSelfContained(value: string): boolean {
  return value.split(".").length === 3;
}

interface ParsedCliArgs {
  command: "serve" | "run" | null;
  token?: string;
  job?: string;
  jobFile?: string;
  tokenFile?: string;
  port?: number;
  backend?: string;
  secret?: string;
  help: boolean;
}

function parseArgs(argv: string[]): ParsedCliArgs {
  const parsed: ParsedCliArgs = { command: null, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    const next = (): string | undefined => {
      index += 1;
      return argv[index];
    };
    if (arg === "serve" || arg === "server") {
      parsed.command = "serve";
    } else if (["run", "job", "replay", "execute"].includes(arg)) {
      parsed.command = "run";
    } else if (arg === "--help" || arg === "-h") {
      parsed.help = true;
    } else if (arg.startsWith("--token=")) {
      parsed.token = arg.slice("--token=".length);
    } else if (arg === "--token" || arg === "-t") {
      const value = next();
      if (value !== undefined) parsed.token = value;
    } else if (arg.startsWith("--job=")) {
      parsed.job = arg.slice("--job=".length);
    } else if (arg === "--job" || arg === "-j") {
      const value = next();
      if (value !== undefined) parsed.job = value;
    } else if (arg.startsWith("--job-file=") || arg.startsWith("--file=")) {
      parsed.jobFile = arg.slice(arg.indexOf("=") + 1);
    } else if (arg === "--job-file" || arg === "--file" || arg === "-f") {
      const value = next();
      if (value !== undefined) parsed.jobFile = value;
    } else if (arg.startsWith("--token-file=")) {
      parsed.tokenFile = arg.slice("--token-file=".length);
    } else if (arg === "--token-file") {
      const value = next();
      if (value !== undefined) parsed.tokenFile = value;
    } else if (arg.startsWith("--port=")) {
      const value = Number(arg.slice("--port=".length));
      if (Number.isFinite(value)) parsed.port = value;
    } else if (arg === "--port") {
      const value = Number(next());
      if (Number.isFinite(value)) parsed.port = value;
    } else if (arg.startsWith("--backend=")) {
      parsed.backend = arg.slice("--backend=".length);
    } else if (arg === "--backend") {
      parsed.backend = next();
    } else if (arg.startsWith("--secret=") || arg.startsWith("--token-secret=")) {
      parsed.secret = arg.slice(arg.indexOf("=") + 1);
    } else if (arg === "--secret" || arg === "--token-secret") {
      parsed.secret = next();
    } else if (!arg.startsWith("-")) {
      if (parsed.command === null && tokenLooksSelfContained(arg)) {
        parsed.command = "run";
        parsed.token = arg;
      } else if (parsed.command === null) {
        parsed.command = "serve";
      } else if (parsed.command === "run" && parsed.token === undefined) {
        parsed.token = arg;
      }
    }
  }
  return parsed;
}

async function loadJobArgument(value: string): Promise<unknown> {
  const trimmed = value.trim();
  if (trimmed === "-") return undefined;
  if (/^[{[]/.test(trimmed) || trimmed === "null") {
    const parsed = parseJsonText(trimmed);
    if (parsed !== undefined) return parsed;
  }
  if (existsSync(trimmed)) {
    const content = await readFile(trimmed, "utf8");
    return parseJsonText(content) ?? content;
  }
  return parseJsonText(trimmed) ?? trimmed;
}

function writeOutput(io: CliIo, text: string): void {
  if (io.stdout !== undefined) io.stdout(text);
  else process.stdout.write(text);
}

export async function runCli(
  argv: string[] = process.argv.slice(2),
  io: CliIo = {},
): Promise<CliOutcome> {
  const parsed = parseArgs(argv);
  if (parsed.help) {
    writeOutput(
      io,
      "usage: kintsugi-runner run --token <signed-token> [--job <json|file>] [--job-file <path>]\n",
    );
    return { exitCode: 0 };
  }
  const env: NodeJS.ProcessEnv = { ...(io.env ?? process.env) };
  if (parsed.secret !== undefined && parsed.secret.trim() !== "") {
    env.KINTSUGI_RUNNER_TOKEN_SECRET = parsed.secret;
  }
  if (parsed.port !== undefined) env.KINTSUGI_RUNNER_PORT = String(parsed.port);
  if (parsed.backend !== undefined) {
    const kind = normalizeRunnerBackend(parsed.backend);
    env.KINTSUGI_RUNNER_BACKEND = kind;
  }
  const config: RunnerConfig = loadRunnerConfig(env);
  let token = parsed.token?.trim() || "";
  if (token === "") {
    token =
      env.KINTSUGI_RUNNER_JOB_TOKEN?.trim() ||
      env.KINTSUGI_RUNNER_TOKEN?.trim() ||
      env.RUNNER_JOB_TOKEN?.trim() ||
      "";
  }
  if (token === "" && parsed.tokenFile !== undefined) {
    token = (await readFile(parsed.tokenFile, "utf8")).trim();
  }

  let jobCandidate: unknown;
  if (parsed.jobFile === undefined && parsed.job === undefined) {
    const envJob = env.KINTSUGI_RUNNER_JOB?.trim();
    if (envJob !== undefined && envJob !== "") {
      jobCandidate = parseJsonText(envJob) ?? envJob;
    }
  }
  if (parsed.jobFile !== undefined) {
    const text = await readFile(parsed.jobFile, "utf8");
    jobCandidate = parseJsonText(text) ?? text;
  } else if (parsed.job !== undefined) {
    jobCandidate = await loadJobArgument(parsed.job);
    if (parsed.job.trim() === "-") {
      const stdinText = io.stdin !== undefined ? await io.stdin() : await readStdinText();
      jobCandidate = parseJsonText(stdinText) ?? stdinText;
    }
  }

  let needsStdin = token === "";
  if (!needsStdin && jobCandidate === undefined) {
    const precheck = verifyRunnerJobToken(token, { secret: config.tokenSecret });
    // Detached or claims-only tokens need the job body from stdin; embedded tokens do not.
    if (!precheck.ok) {
      needsStdin = precheck.reason === "missing_job";
    } else {
      const hasJobContent = [
        "workflow",
        "patchedWorkflow",
        "patched_workflow",
        "payload",
        "cassette",
        "assertions",
      ].some((key) => Object.hasOwn(precheck.job, key));
      needsStdin = !hasJobContent;
    }
  }
  if (needsStdin && !process.stdin.isTTY) {
    const stdinText = io.stdin !== undefined ? await io.stdin() : await readStdinText();
    const trimmed = stdinText.trim();
    if (trimmed !== "") {
      const parsedStdin = parseJsonText(trimmed);
      if (typeof parsedStdin === "string") {
        if (token === "") token = parsedStdin.trim();
      } else if (isRecord(parsedStdin)) {
        for (const key of ["token", "jobToken", "job_token", "runnerToken"]) {
          const value = parsedStdin[key];
          if (token === "" && typeof value === "string" && value.trim() !== "") {
            token = value.trim();
          }
        }
        if (isRecord(parsedStdin.job)) {
          if (jobCandidate === undefined) jobCandidate = parsedStdin.job;
        } else if (
          jobCandidate === undefined &&
          (parsedStdin.token === undefined ||
            ["workflow", "patchedWorkflow", "patched_workflow", "payload", "cassette"].some(
              (key) => Object.hasOwn(parsedStdin, key),
            ))
        ) {
          const copy: UnknownRecord = { ...parsedStdin };
          for (const key of ["token", "jobToken", "job_token", "runnerToken"]) {
            delete copy[key];
          }
          jobCandidate = copy;
        }
      } else if (jobCandidate === undefined && tokenLooksSelfContained(trimmed)) {
        if (token === "") token = trimmed;
      } else if (jobCandidate === undefined) {
        jobCandidate = parsedStdin ?? trimmed;
      }
    }
  }

  const fail = (error: UnknownRecord, exitCode = 1): CliOutcome => {
    writeOutput(io, `${JSON.stringify(error)}\n`);
    return { exitCode, error };
  };

  if (token === "") {
    return fail({
      error: "unauthorized",
      reason: "missing_token",
      status: 401,
    });
  }
  const jobText = jobCandidate === undefined ? undefined : JSON.stringify(jobCandidate);
  const suppliedJob =
    jobText === undefined ? undefined : (JSON.parse(jobText) as unknown);
  const verification = verifyRunnerJobToken(token, {
    secret: config.tokenSecret,
    job: suppliedJob,
  });
  if (!verification.ok) {
    const status = verification.status === 400 ? 400 : 401;
    return fail({
      error: status === 401 ? "unauthorized" : "invalid_request",
      reason: verification.reason,
      status,
    });
  }
  let normalized;
  try {
    normalized = normalizeRunnerJob(verification.job);
  } catch (error) {
    return fail({
      error: "invalid_request",
      reason: "invalid_job",
      status: 400,
      message: error instanceof Error ? error.message : undefined,
    });
  }
  const runner =
    io.runner ??
    createRunner({
      env,
      config,
      backend: env.KINTSUGI_RUNNER_BACKEND,
    });
  try {
    const report = await runner.run(normalized);
    writeOutput(io, `${JSON.stringify(report)}\n`);
    return { exitCode: 0, report };
  } catch (error) {
    return fail({
      error: "runner_error",
      status: 500,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export const runCliOnce = runCli;
export const parseCliArgs = parseArgs;

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  runCli().then(
    (outcome) => {
      if (outcome.exitCode !== 0) process.exitCode = outcome.exitCode;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
