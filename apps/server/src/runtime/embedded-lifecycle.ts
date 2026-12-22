/**
 * Embedded Postgres lifecycle (issue #353): owns teardown for a running
 * embedded cluster so non-signal exits (uncaught exceptions, process.exit,
 * abrupt death) do not leave the postmaster and ephemeral data directory
 * behind. The library's own exit hook is stripped by `embedded-postgres.ts`
 * because it preempts the receiver's graceful signal drain.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Writable } from "node:stream";
import type { Logger } from "../logging/index.js";

const STOP_TIMEOUT_MS = 4000;
const WATCHDOG_EXIT_TIMEOUT_MS = 1500;
const WATCHDOG_KILL_TIMEOUT_MS = 500;

export interface EmbeddedLifecycleOptions {
  dataDir: string;
  ephemeral: boolean;
  logger: Logger;
  stopPostgres: () => Promise<void>;
}

export interface EmbeddedLifecycle {
  activate(): void;
  stop(): Promise<void>;
}

/**
 * Reads the postmaster PID from the first line of `<dataDir>/postmaster.pid`.
 * Postgres writes this file before `embedded-postgres.start()` resolves.
 */
function readPostmasterPid(dataDir: string): number | null {
  try {
    const raw = readFileSync(join(dataDir, "postmaster.pid"), "utf8");
    const first = (raw.split(/\r?\n/, 1)[0] ?? "").trim();
    if (!/^\d+$/.test(first)) return null;
    const pid = Number(first);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolveResult, rejectResult) => {
    const timer = setTimeout(() => rejectResult(new Error(`${label} timed out`)), ms);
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

/**
 * Self-contained watchdog: holds only the parent's stdin pipe and minimal
 * non-secret env (PID, data dir, ephemeral flag). When the pipe closes because
 * the parent died, it signals the postmaster, waits for it to exit (escalating
 * to SIGKILL), removes an ephemeral directory after death, and exits.
 */
const WATCHDOG_SCRIPT = `
const fs = require("node:fs");
const path = require("node:path");
const configuredPid = Number(process.env.KINTSUGI_PG_WATCHDOG_PID);
const dir = process.env.KINTSUGI_PG_WATCHDOG_DIR || "";
const ephemeral = process.env.KINTSUGI_PG_WATCHDOG_EPHEMERAL === "1";

function readPid() {
  if (Number.isInteger(configuredPid) && configuredPid > 0) return configuredPid;
  try {
    const raw = fs.readFileSync(path.join(dir, "postmaster.pid"), "utf8");
    const first = raw.split(/\\r?\\n/, 1)[0].trim();
    const parsed = Number(first);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function signal(pid, name) {
  if (pid <= 0) return;
  try {
    process.kill(pid, name);
  } catch {}
}

function alive(pid) {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === "EPERM");
  }
}

function removeDir() {
  if (!ephemeral || dir === "") return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cleanup() {
  const pid = readPid();
  signal(pid, ephemeral ? "SIGQUIT" : "SIGINT");
  const deadline = Date.now() + 4000;
  while (alive(pid) && Date.now() < deadline) await wait(100);
  if (alive(pid)) {
    signal(pid, "SIGKILL");
    const killDeadline = Date.now() + 1000;
    while (alive(pid) && Date.now() < killDeadline) await wait(50);
  }
  removeDir();
  process.exit(0);
}

let started = false;
function trigger() {
  if (started) return;
  started = true;
  cleanup().catch(() => {
    removeDir();
    process.exit(0);
  });
}

process.stdin.on("end", trigger);
process.stdin.on("close", trigger);
process.stdin.on("error", trigger);
process.stdin.resume();
`;

export function createEmbeddedLifecycle(
  options: EmbeddedLifecycleOptions,
): EmbeddedLifecycle {
  const { dataDir, ephemeral, logger, stopPostgres } = options;

  let activated = false;
  let completed = false;
  let exitHandled = false;
  let knownPid: number | null = null;
  let watchdog: ChildProcess | null = null;
  let exitListener: (() => void) | null = null;
  let stopPromise: Promise<void> | null = null;

  const warn = (message: string, fields?: Record<string, unknown>): void => {
    try {
      logger.warn(message, fields);
    } catch {
      // Logging must never break cleanup or exit handling.
    }
  };

  const signalPid = (pid: number | null, name: NodeJS.Signals): void => {
    if (pid === null) return;
    try {
      process.kill(pid, name);
    } catch {
      // Already gone or not ours to signal; best effort only.
    }
  };

  const resolvePid = (): number | null => knownPid ?? readPostmasterPid(dataDir);

  const synchronousExitCleanup = (): void => {
    if (exitHandled || completed) return;
    exitHandled = true;
    try {
      const pid = resolvePid();
      if (pid !== null) {
        knownPid = pid;
        signalPid(pid, ephemeral ? "SIGQUIT" : "SIGINT");
      }
    } catch {
      // Exit handlers must never throw.
    }
    try {
      if (ephemeral) rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // Best effort; the watchdog retries directory removal after process death.
    }
  };

  const startWatchdog = (): void => {
    try {
      const child = spawn(
        process.execPath,
        ["--input-type=commonjs", "-e", WATCHDOG_SCRIPT],
        {
          detached: process.platform !== "win32",
          stdio: ["pipe", "ignore", "ignore"],
          env: {
            KINTSUGI_PG_WATCHDOG_PID: knownPid === null ? "" : String(knownPid),
            KINTSUGI_PG_WATCHDOG_DIR: dataDir,
            KINTSUGI_PG_WATCHDOG_EPHEMERAL: ephemeral ? "1" : "0",
          },
        },
      );
      watchdog = child;
      child.on("error", (error: Error) => {
        warn("embedded Postgres watchdog failed", { error: errorMessage(error) });
        if (watchdog === child) watchdog = null;
      });
      const stdin = child.stdin as (Writable & { unref?: () => void }) | null;
      stdin?.on("error", () => undefined);
      stdin?.unref?.();
      child.unref();
    } catch (error) {
      warn("embedded Postgres watchdog failed", { error: errorMessage(error) });
    }
  };

  const disposeWatchdog = async (): Promise<void> => {
    const child = watchdog;
    watchdog = null;
    if (child === null) return;
    const exited = new Promise<void>((resolveExit) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolveExit();
        return;
      }
      child.once("exit", () => resolveExit());
      child.once("error", () => resolveExit());
    });
    try {
      child.stdin?.end();
    } catch {
      // Pipe may already be closed.
    }
    try {
      await withTimeout(exited, WATCHDOG_EXIT_TIMEOUT_MS, "embedded Postgres watchdog exit");
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
      await withTimeout(exited, WATCHDOG_KILL_TIMEOUT_MS, "watchdog kill").catch(
        () => undefined,
      );
    }
  };

  const forceKillPostmaster = (): void => {
    const pid = resolvePid();
    if (pid !== null) {
      knownPid = pid;
      signalPid(pid, "SIGKILL");
    }
  };

  const stop = (): Promise<void> => {
    if (stopPromise !== null) return stopPromise;
    stopPromise = (async () => {
      try {
        await withTimeout(
          Promise.resolve().then(stopPostgres),
          STOP_TIMEOUT_MS,
          "embedded postgres stop",
        );
      } catch (error) {
        warn("embedded Postgres stop failed", { error: errorMessage(error) });
        forceKillPostmaster();
      } finally {
        if (ephemeral) {
          try {
            rmSync(dataDir, { recursive: true, force: true });
          } catch {
            // Best effort.
          }
        }
        completed = true;
        if (exitListener !== null) {
          process.removeListener("exit", exitListener);
          exitListener = null;
        }
        await disposeWatchdog();
      }
    })();
    return stopPromise;
  };

  const activate = (): void => {
    if (activated || completed) return;
    activated = true;
    knownPid = readPostmasterPid(dataDir);
    startWatchdog();
    exitListener = synchronousExitCleanup;
    process.once("exit", exitListener);
  };

  return { activate, stop };
}
