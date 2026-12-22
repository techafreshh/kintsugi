import { spawn, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Embedded Postgres non-signal exit cleanup (issue #353): uncaught exceptions,
 * explicit process.exit(), and abrupt SIGKILL must release the postmaster's
 * port, remove ephemeral data dirs, and preserve persistent data dirs.
 */

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const LOADER_URL = pathToFileURL(resolve(REPO_ROOT, "eval/loader.mjs")).href;
const RUNTIME_ENTRY_URL = pathToFileURL(
  resolve(REPO_ROOT, "apps/server/src/runtime/embedded-postgres.ts"),
).href;

const RUNTIME_SCRIPT = `
import { ensureRuntimeDatabase } from ${JSON.stringify(RUNTIME_ENTRY_URL)};
const logger = { info() {}, warn() {}, error() {} };
const handle = await ensureRuntimeDatabase(process.env, "", logger);
globalThis.__kintsugiRuntimeHandle = handle;
process.stdout.write("READY\\n");
process.stdin.setEncoding("utf8");
process.stdin.once("data", (chunk) => {
  const mode = String(chunk).trim();
  if (mode === "throw") throw new Error("simulated uncaught runtime exception");
  if (mode === "exit") process.exit(17);
});
`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function freePort(): Promise<number> {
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

function canBind(port: number): Promise<boolean> {
  return new Promise((resolveBind) => {
    const server = createServer();
    server.once("error", () => resolveBind(false));
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      server.close(() => resolveBind(true));
    });
  });
}

function isListening(port: number): Promise<boolean> {
  return new Promise((resolveListening) => {
    const socket = connect({ host: "127.0.0.1", port });
    const done = (value: boolean): void => {
      socket.removeAllListeners();
      socket.destroy();
      resolveListening(value);
    };
    socket.setTimeout(500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(100);
  }
  throw new Error(`timed out after ${timeoutMs}ms waiting for ${label}`);
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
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

interface SpawnedRuntime {
  child: ChildProcess;
  logs(): string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  send(mode: string): void;
}

function spawnRuntime(env: NodeJS.ProcessEnv): SpawnedRuntime {
  const child = spawn(
    process.execPath,
    [
      "--experimental-transform-types",
      "--no-warnings",
      "--import",
      LOADER_URL,
      "--input-type=module",
      "-e",
      RUNTIME_SCRIPT,
    ],
    { cwd: REPO_ROOT, env, stdio: ["pipe", "pipe", "pipe"] },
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
  return {
    child,
    logs: () => chunks.join(""),
    exited,
    send: (mode: string) => {
      child.stdin?.write(`${mode}\n`);
      child.stdin?.end();
    },
  };
}

function runtimeEnv(
  tempRoot: string,
  pgPort: number,
  overrides: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    TMPDIR: tempRoot,
    TMP: tempRoot,
    TEMP: tempRoot,
    KINTSUGI_DB_PATH: ":memory:",
    KINTSUGI_EPHEMERAL_DB: "",
    KINTSUGI_PG_DATA_DIR: "",
    KINTSUGI_EMBEDDED_POSTGRES: "1",
    DATABASE_URL: "",
    POSTGRES_HOST: "127.0.0.1",
    POSTGRES_PORT: String(pgPort),
    POSTGRES_USER: "kintsugi",
    POSTGRES_PASSWORD: "",
    POSTGRES_DB: "kintsugi",
    KINTSUGI_PG_DEBUG: "",
    ...overrides,
  };
}

function ephemeralDirs(tempRoot: string): string[] {
  return readdirSync(tempRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("kintsugi-pg-"))
    .map((entry) => entry.name);
}

async function waitForReady(
  runtime: SpawnedRuntime,
  pgPort: number,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (runtime.child.exitCode !== null || runtime.child.signalCode !== null) {
      throw new Error(`runtime exited before ready:\n${runtime.logs()}`);
    }
    if (runtime.logs().includes("READY") && (await isListening(pgPort))) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for embedded Postgres readiness:\n${runtime.logs()}`);
}

async function killIfRunning(runtime: SpawnedRuntime): Promise<void> {
  if (runtime.child.exitCode === null && runtime.child.signalCode === null) {
    runtime.child.kill("SIGKILL");
    await runtime.exited.catch(() => undefined);
  }
}

function killOrphanPostmasters(tempRoot: string): void {
  try {
    for (const entry of readdirSync(tempRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pidFile = join(tempRoot, entry.name, "postmaster.pid");
      if (!existsSync(pidFile)) continue;
      try {
        const raw = readFileSync(pidFile, "utf8");
        const pid = Number((raw.split(/\r?\n/, 1)[0] ?? "").trim());
        if (Number.isInteger(pid) && pid > 0) process.kill(pid, "SIGKILL");
      } catch {
        // Best-effort test cleanup.
      }
    }
  } catch {
    // Best-effort test cleanup.
  }
}

async function cleanup(runtime: SpawnedRuntime | null, tempRoot: string): Promise<void> {
  if (runtime !== null) await killIfRunning(runtime);
  killOrphanPostmasters(tempRoot);
  rmSync(tempRoot, { recursive: true, force: true });
}

describe("embedded Postgres non-signal exit cleanup", () => {
  it(
    "releases the port and removes the ephemeral data dir after an uncaught exception",
    async () => {
      const pgPort = await freePort();
      const tempRoot = mkdtempSync(join(tmpdir(), "kintsugi-cleanup-throw-"));
      const runtime = spawnRuntime(runtimeEnv(tempRoot, pgPort));
      try {
        await waitForReady(runtime, pgPort);
        expect(ephemeralDirs(tempRoot).length).toBeGreaterThan(0);
        runtime.send("throw");
        const exit = await withTimeout(
          runtime.exited,
          10_000,
          `runtime did not exit after uncaught exception:\n${runtime.logs()}`,
        );
        expect(exit.code).toBe(1);
        await waitUntil(
          () => canBind(pgPort),
          5_000,
          "embedded Postgres port release after uncaught exception",
        );
        await waitUntil(
          () => ephemeralDirs(tempRoot).length === 0,
          5_000,
          "ephemeral data dir removal after uncaught exception",
        );
      } finally {
        await cleanup(runtime, tempRoot);
      }
    },
    45_000,
  );

  it(
    "releases the port and removes the ephemeral data dir after explicit process.exit()",
    async () => {
      const pgPort = await freePort();
      const tempRoot = mkdtempSync(join(tmpdir(), "kintsugi-cleanup-exit-"));
      const runtime = spawnRuntime(runtimeEnv(tempRoot, pgPort));
      try {
        await waitForReady(runtime, pgPort);
        expect(ephemeralDirs(tempRoot).length).toBeGreaterThan(0);
        runtime.send("exit");
        const exit = await withTimeout(
          runtime.exited,
          10_000,
          `runtime did not honor process.exit(17):\n${runtime.logs()}`,
        );
        expect(exit.code).toBe(17);
        await waitUntil(
          () => canBind(pgPort),
          5_000,
          "embedded Postgres port release after process.exit",
        );
        await waitUntil(
          () => ephemeralDirs(tempRoot).length === 0,
          5_000,
          "ephemeral data dir removal after process.exit",
        );
      } finally {
        await cleanup(runtime, tempRoot);
      }
    },
    45_000,
  );

  it(
    "releases the port but preserves the persistent data dir after process.exit()",
    async () => {
      const pgPort = await freePort();
      const tempRoot = mkdtempSync(join(tmpdir(), "kintsugi-cleanup-persistent-"));
      const dataDir = join(tempRoot, "persistent-pg");
      const runtime = spawnRuntime(
        runtimeEnv(tempRoot, pgPort, {
          KINTSUGI_DB_PATH: "",
          KINTSUGI_PG_DATA_DIR: dataDir,
        }),
      );
      try {
        await waitForReady(runtime, pgPort);
        expect(existsSync(join(dataDir, "PG_VERSION"))).toBe(true);
        runtime.send("exit");
        const exit = await withTimeout(
          runtime.exited,
          10_000,
          `runtime did not honor process.exit(17):\n${runtime.logs()}`,
        );
        expect(exit.code).toBe(17);
        await waitUntil(
          () => canBind(pgPort),
          5_000,
          "embedded Postgres port release for persistent cluster",
        );
        expect(existsSync(join(dataDir, "PG_VERSION"))).toBe(true);
      } finally {
        await cleanup(runtime, tempRoot);
      }
    },
    45_000,
  );

  it(
    "watchdog releases the port and removes the ephemeral data dir after SIGKILL",
    async () => {
      const pgPort = await freePort();
      const tempRoot = mkdtempSync(join(tmpdir(), "kintsugi-cleanup-sigkill-"));
      const runtime = spawnRuntime(runtimeEnv(tempRoot, pgPort));
      try {
        await waitForReady(runtime, pgPort);
        expect(ephemeralDirs(tempRoot).length).toBeGreaterThan(0);
        runtime.child.kill("SIGKILL");
        const exit = await withTimeout(
          runtime.exited,
          10_000,
          `runtime did not die on SIGKILL:\n${runtime.logs()}`,
        );
        expect(exit.signal).toBe("SIGKILL");
        await waitUntil(
          () => canBind(pgPort),
          8_000,
          "embedded Postgres port release after SIGKILL",
        );
        await waitUntil(
          () => ephemeralDirs(tempRoot).length === 0,
          8_000,
          "ephemeral data dir removal after SIGKILL",
        );
      } finally {
        await cleanup(runtime, tempRoot);
      }
    },
    45_000,
  );
});
