/**
 * Real worker child-process harness for issue #115 crash tests: spawns the
 * TypeScript worker entrypoint straight from source through the repo's
 * `eval/loader.mjs`, captures logs, waits for the ready line, and exposes
 * SIGKILL (`kill`) plus graceful SIGTERM (`stop`) shutdown helpers.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = resolve(
  fileURLToPath(new URL("../../../../../", import.meta.url)),
);
const LOADER_URL = pathToFileURL(resolve(REPO_ROOT, "eval/loader.mjs")).href;
const WORKER_ENTRY = resolve(REPO_ROOT, "apps/server/src/worker/main.ts");

export interface ReliabilityWorkerEnvInput {
  databaseUrl: string;
  artifactsDir: string;
  encryptionKey: string;
  encryptionKeyId: string;
  overrides?: NodeJS.ProcessEnv;
}

/** Deterministic worker/test enqueue env with fast expiry + supervision. */
export function buildReliabilityWorkerEnv(
  input: ReliabilityWorkerEnvInput,
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DATABASE_URL: input.databaseUrl,
    KINTSUGI_ARTIFACTS_DIR: input.artifactsDir,
    KINTSUGI_ENCRYPTION_KEY: input.encryptionKey,
    KINTSUGI_ENCRYPTION_KEY_ID: input.encryptionKeyId,
    KINTSUGI_MOCK_LLM: "",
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
    KINTSUGI_VERIFY_PROD_POLL_INTERVAL_SECONDS: "1",
    QUEUE_RETRY_LIMIT: "3",
    QUEUE_RETRY_DELAY_SECONDS: "0",
    QUEUE_RETRY_BACKOFF: "false",
    QUEUE_EXPIRE_SECONDS: "1",
    QUEUE_SUPERVISE_INTERVAL_SECONDS: "1",
    QUEUE_MONITOR_INTERVAL_SECONDS: "1",
    ...input.overrides,
  };
}

export interface WorkerExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
  error: Error | null;
}

export interface ReliabilityWorker {
  readonly child: ChildProcess;
  logs(): string;
  isRunning(): boolean;
  waitForReady(timeoutMs?: number): Promise<void>;
  exited(): Promise<WorkerExitInfo>;
  kill(): Promise<void>;
  stop(): Promise<void>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export interface StartWorkerOptions {
  readyTimeoutMs?: number;
  waitForReady?: boolean;
}

export async function startWorkerProcess(
  env: NodeJS.ProcessEnv,
  options: StartWorkerOptions = {},
): Promise<ReliabilityWorker> {
  const child = spawn(
    process.execPath,
    [
      "--experimental-transform-types",
      "--no-warnings",
      "--import",
      LOADER_URL,
      WORKER_ENTRY,
    ],
    {
      cwd: REPO_ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const chunks: string[] = [];
  const push = (chunk: unknown): void => {
    if (typeof chunk === "string") chunks.push(chunk);
    else if (Buffer.isBuffer(chunk)) chunks.push(chunk.toString("utf8"));
    else if (chunk instanceof Uint8Array) {
      chunks.push(Buffer.from(chunk).toString("utf8"));
    }
  };
  child.stdout?.on("data", push);
  child.stderr?.on("data", push);

  let exitInfo: WorkerExitInfo | null = null;
  const exitPromise = new Promise<WorkerExitInfo>((resolveExit) => {
    const finish = (info: WorkerExitInfo): void => {
      if (exitInfo !== null) return;
      exitInfo = info;
      resolveExit(info);
    };
    child.once("exit", (code, signal) => {
      finish({ code, signal, error: null });
    });
    child.once("error", (error) => {
      push(`spawn error: ${error.message}\n`);
      finish({ code: null, signal: null, error });
    });
  });

  function logs(): string {
    const text = chunks.join("");
    return text.length > 60_000 ? text.slice(-60_000) : text;
  }

  function isRunning(): boolean {
    return (
      exitInfo === null && child.exitCode === null && child.signalCode === null
    );
  }

  async function waitForReady(timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (/kintsugi worker ready/.test(logs())) return;
      if (!isRunning()) {
        throw new Error(
          `worker exited before becoming ready.\n${logs()}`,
        );
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `timed out after ${timeoutMs}ms waiting for worker ready.\n${logs()}`,
        );
      }
      await sleep(50);
    }
  }

  async function kill(): Promise<void> {
    if (isRunning()) {
      try {
        child.kill("SIGKILL");
      } catch {
        // It may have exited between the check and the signal.
      }
    }
    await Promise.race([exitPromise, sleep(5_000)]);
  }

  async function stop(): Promise<void> {
    if (!isRunning()) {
      await exitPromise;
      return;
    }
    try {
      child.kill("SIGTERM");
    } catch {
      // Best effort before the forced deadline.
    }
    const exited = await Promise.race([
      exitPromise.then(() => true),
      sleep(5_000).then(() => false),
    ]);
    if (!exited && isRunning()) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Best effort after the graceful deadline.
      }
      await Promise.race([exitPromise, sleep(2_000)]);
    }
  }

  const worker: ReliabilityWorker = {
    child,
    logs,
    isRunning,
    waitForReady,
    exited: () => exitPromise,
    kill,
    stop,
  };
  if (options.waitForReady !== false) {
    try {
      await waitForReady(options.readyTimeoutMs ?? 30_000);
    } catch (error) {
      await kill().catch(() => undefined);
      throw error;
    }
  }
  return worker;
}
