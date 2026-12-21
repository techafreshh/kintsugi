/**
 * Child-process and loopback helpers for the E2E stack: free ports, managed
 * service processes with captured logs and early-exit detection, readiness
 * polling, log waiting, graceful SIGTERM -> SIGKILL stop, and one-shot command
 * execution for the migration CLI.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(fileURLToPath(new URL("../../", import.meta.url)));

export function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export function freePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        rejectPort(new Error("freePort did not receive a TCP address"));
        return;
      }
      const port = address.port;
      server.close((error) => {
        if (error !== undefined) rejectPort(error);
        else resolvePort(port);
      });
    });
  });
}

export interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
  error: Error | null;
}

export interface ManagedProcess {
  readonly name: string;
  readonly child: ChildProcess;
  logs(): string;
  isRunning(): boolean;
  exited(): Promise<ExitInfo>;
  stop(): Promise<void>;
}

export interface SpawnServiceOptions {
  env?: NodeJS.ProcessEnv;
}

export function spawnService(
  name: string,
  args: readonly string[],
  options: SpawnServiceOptions = {},
): ManagedProcess {
  const child = spawn(process.execPath, [...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...options.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks: string[] = [];
  const push = (chunk: unknown): void => {
    if (typeof chunk === "string") chunks.push(chunk);
    else if (Buffer.isBuffer(chunk)) chunks.push(chunk.toString("utf8"));
    else if (chunk instanceof Uint8Array) chunks.push(Buffer.from(chunk).toString("utf8"));
  };
  child.stdout?.on("data", push);
  child.stderr?.on("data", push);

  let exitInfo: ExitInfo | null = null;
  const exitPromise = new Promise<ExitInfo>((resolveExit) => {
    const finish = (info: ExitInfo): void => {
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
    return exitInfo === null && child.exitCode === null && child.signalCode === null;
  }

  function stop(): Promise<void> {
    if (!isRunning()) return exitPromise.then(() => undefined);
    try {
      child.kill("SIGTERM");
    } catch {
      // The process may have exited between the check and the signal.
    }
    return Promise.race([
      exitPromise.then(() => true),
      sleep(8_000).then(() => false),
    ]).then(async (exitedGracefully) => {
      if (!exitedGracefully && isRunning()) {
        try {
          child.kill("SIGKILL");
        } catch {
          // Best effort after the graceful deadline.
        }
        await Promise.race([exitPromise, sleep(2_000)]);
      }
    });
  }

  return {
    name,
    child,
    logs,
    isRunning,
    exited: () => exitPromise,
    stop,
  };
}

export function stopProcess(process: ManagedProcess): Promise<void> {
  return process.stop();
}

export interface WaitForHttpOptions {
  timeoutMs?: number;
  label?: string;
  alive?: () => boolean;
  logs?: () => string;
}

export async function waitForHttpOk(
  url: string,
  options: WaitForHttpOptions = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const label = options.label ?? url;
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response yet";
  for (;;) {
    if (options.alive !== undefined && !options.alive()) {
      throw new Error(
        `${label} exited before becoming ready.\n${options.logs?.() ?? ""}`,
      );
    }
    try {
      const response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(1_500),
      });
      if (response.status >= 200 && response.status < 300) {
        await response.body?.cancel().catch(() => undefined);
        return;
      }
      await response.body?.cancel().catch(() => undefined);
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (Date.now() >= deadline) {
      const processLogs =
        options.logs === undefined ? "" : `\n${options.logs()}`;
      throw new Error(
        `Timed out after ${timeoutMs}ms waiting for ${label} (${url}): ${lastError}${processLogs}`,
      );
    }
    await sleep(100);
  }
}

export async function waitForLog(
  process: ManagedProcess,
  pattern: RegExp | string,
  timeoutMs = 20_000,
): Promise<void> {
  const matcher =
    typeof pattern === "string"
      ? new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      : pattern;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (matcher.test(process.logs())) return;
    if (!process.isRunning()) {
      throw new Error(
        `${process.name} exited before matching ${String(pattern)}.\n${process.logs()}`,
      );
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out after ${timeoutMs}ms waiting for ${process.name} log ${String(pattern)}.\n${process.logs()}`,
      );
    }
    await sleep(50);
  }
}

export interface RunToCompletionInput {
  name: string;
  args: readonly string[];
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export interface RunToCompletionResult {
  stdout: string;
  stderr: string;
}

export function runToCompletion(
  input: RunToCompletionInput,
): Promise<RunToCompletionResult> {
  const timeoutMs = input.timeoutMs ?? 60_000;
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [...input.args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...input.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (error: Error | null, result?: RunToCompletionResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error !== null) rejectRun(error);
      else resolveRun(result ?? { stdout, stderr });
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore kill errors while rejecting the timeout.
      }
      finish(
        new Error(
          `${input.name} timed out after ${timeoutMs}ms.\nstdout:\n${stdout}\nstderr:\n${stderr}`,
        ),
      );
    }, timeoutMs);
    child.stdout?.on("data", (chunk: unknown) => {
      stdout += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    });
    child.stderr?.on("data", (chunk: unknown) => {
      stderr += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    });
    child.once("error", (error) => {
      finish(
        new Error(
          `${input.name} failed to start: ${error.message}\nstdout:\n${stdout}\nstderr:\n${stderr}`,
        ),
      );
    });
    child.once("close", (code, signal) => {
      if (code === 0) {
        finish(null, { stdout, stderr });
        return;
      }
      finish(
        new Error(
          `${input.name} exited with code ${String(code)} signal ${String(signal)}.\nstdout:\n${stdout}\nstderr:\n${stderr}`,
        ),
      );
    });
  });
}
