/**
 * Shared source-entry runtime harness for root black-box suites: spawns the
 * receiver/API TypeScript entrypoints through `eval/loader.mjs` (optionally
 * piping stdin), builds the embedded-Postgres receiver boot env, polls
 * `/healthz`, and supervises graceful or forced shutdown.
 */
import {
  spawn,
  type ChildProcess,
  type StdioOptions,
} from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolve(
  fileURLToPath(new URL("../../", import.meta.url)),
);
const LOADER_URL = pathToFileURL(resolve(REPO_ROOT, "eval/loader.mjs")).href;
const KILL_GRACE_MS = 5_000;

export const API_ENTRY = resolve(REPO_ROOT, "apps/server/src/main.ts");
export const RECEIVER_ENTRY = resolve(REPO_ROOT, "src/receiver/app.ts");

export function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolveResult, rejectResult) => {
    const timer = setTimeout(() => rejectResult(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolveResult(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        rejectResult(error);
      },
    );
  });
}

export function freePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        rejectPort(new Error("no tcp address"));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? rejectPort(error) : resolvePort(port)));
    });
  });
}

export interface SpawnedRuntime {
  child: ChildProcess;
  logs(): string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

export interface SpawnRuntimeEntryOptions {
  /** Pipe child stdin so callers can drive stdin-protocol entries. */
  stdin?: boolean;
}

export function spawnRuntimeEntry(
  entry: string,
  env: NodeJS.ProcessEnv,
  options: SpawnRuntimeEntryOptions = {},
): SpawnedRuntime {
  const stdio: StdioOptions = [
    options.stdin === true ? "pipe" : "ignore",
    "pipe",
    "pipe",
  ];
  const child = spawn(
    process.execPath,
    [
      "--experimental-transform-types",
      "--no-warnings",
      "--import",
      LOADER_URL,
      entry,
    ],
    { cwd: REPO_ROOT, env, stdio },
  );
  const chunks: string[] = [];
  const push = (chunk: Buffer | string): void => {
    chunks.push(chunk.toString());
  };
  child.stdout?.on("data", push);
  child.stderr?.on("data", push);
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolveExit, rejectExit) => {
      child.once("close", (code, signal) => resolveExit({ code, signal }));
      child.once("error", rejectExit);
    },
  );
  exited.catch(() => undefined);
  return { child, logs: () => chunks.join(""), exited };
}

export function spawnReceiver(env: NodeJS.ProcessEnv): SpawnedRuntime {
  return spawnRuntimeEntry(RECEIVER_ENTRY, env);
}

export interface ReceiverEnvInput {
  port: number;
  pgPort: number;
  artifactsDir: string;
  webRoot: string;
  overrides?: NodeJS.ProcessEnv;
}

/** Unified-receiver boot env with embedded Postgres and blanked providers. */
export function buildReceiverEnv(input: ReceiverEnvInput): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PORT: String(input.port),
    KINTSUGI_PORT: "",
    KINTSUGI_DB_PATH: ":memory:",
    KINTSUGI_EMBEDDED_POSTGRES: "1",
    KINTSUGI_PG_DATA_DIR: "",
    KINTSUGI_SEED_DEMO: "",
    DATABASE_URL: "",
    POSTGRES_HOST: "127.0.0.1",
    POSTGRES_PORT: String(input.pgPort),
    POSTGRES_USER: "kintsugi",
    POSTGRES_PASSWORD: "",
    POSTGRES_DB: "kintsugi",
    KINTSUGI_ARTIFACTS_DIR: input.artifactsDir,
    KINTSUGI_WEB_ROOT: input.webRoot,
    KINTSUGI_ENCRYPTION_KEY: "",
    KINTSUGI_ENCRYPTION_KEY_ID: "",
    KINTSUGI_MOCK_LLM: "",
    KINTSUGI_MOCK_LLM_SCENARIO: "",
    MOCK_LLM_SCENARIO: "",
    MOCK_LLM_RESPONSE: "",
    LLM_PROVIDER: "",
    OPENROUTER_API_KEY: "",
    OPENROUTER_BASE_URL: "",
    DEEPSEEK_API_KEY: "",
    DEEPSEEK_BASE_URL: "",
    TINYFISH_API_KEY: "",
    TINYFISH_API_BASE_URL: "",
    N8N_BASE_URL: "",
    N8N_API_KEY: "",
    KINTSUGI_RUNNER_URL: "",
    KINTSUGI_RUNNER_TOKEN_SECRET: "",
    DASHBOARD_TOKEN: "",
    KINTSUGI_PUBLIC_URL: "",
    ...input.overrides,
  };
}

export async function waitForHealthy(
  spawned: SpawnedRuntime,
  port: number,
  timeoutMs = 45_000,
): Promise<void> {
  const url = `http://127.0.0.1:${port}/healthz`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (spawned.child.exitCode !== null || spawned.child.signalCode !== null) {
      throw new Error(`runtime exited before becoming ready:\n${spawned.logs()}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.status === 200 && (await response.text()) === '{"ok":true}') return;
    } catch {
      // Not listening yet.
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${url}:\n${spawned.logs()}`);
}

export async function stopWithSignal(
  spawned: SpawnedRuntime,
  signal: NodeJS.Signals,
  budgetMs: number,
): Promise<{ code: number | null; signal: NodeJS.Signals | null; logs: string }> {
  spawned.child.kill(signal);
  try {
    const exit = await withTimeout(
      spawned.exited,
      budgetMs,
      `runtime did not exit within ${budgetMs}ms`,
    );
    return { ...exit, logs: spawned.logs() };
  } catch (error) {
    if (spawned.child.exitCode === null && spawned.child.signalCode === null) {
      spawned.child.kill("SIGKILL");
      await spawned.exited.catch(() => undefined);
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${message}\n${spawned.logs()}`);
  }
}

export async function killIfRunning(spawned: SpawnedRuntime): Promise<void> {
  if (spawned.child.exitCode === null && spawned.child.signalCode === null) {
    spawned.child.kill("SIGTERM");
    const exited = await Promise.race([
      spawned.exited.then(() => true),
      sleep(KILL_GRACE_MS).then(() => false),
    ]);
    if (!exited && spawned.child.exitCode === null && spawned.child.signalCode === null) {
      spawned.child.kill("SIGKILL");
      await spawned.exited.catch(() => undefined);
    }
  }
}
