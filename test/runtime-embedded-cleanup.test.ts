import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  freePort,
  sleep,
  spawnRuntimeEntry,
  type SpawnedRuntime,
  withTimeout,
} from "./support/spawned-runtime.js";

/**
 * Embedded Postgres non-signal exit cleanup (issue #353): uncaught exceptions,
 * explicit process.exit(), and abrupt SIGKILL must release the postmaster's
 * port, remove ephemeral data dirs, and preserve persistent data dirs.
 */

const RUNTIME_ENTRY_URL = new URL(
  "../apps/server/src/runtime/embedded-postgres.ts",
  import.meta.url,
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

function spawnCleanupRuntime(
  tempRoot: string,
  pgPort: number,
  overrides: NodeJS.ProcessEnv = {},
): SpawnedRuntime {
  const scriptPath = join(tempRoot, "runtime-script.mjs");
  writeFileSync(scriptPath, RUNTIME_SCRIPT);
  return spawnRuntimeEntry(scriptPath, runtimeEnv(tempRoot, pgPort, overrides), {
    stdin: true,
  });
}

function send(runtime: SpawnedRuntime, mode: string): void {
  runtime.child.stdin?.write(`${mode}\n`);
  runtime.child.stdin?.end();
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

async function killRuntimeAbruptly(runtime: SpawnedRuntime): Promise<void> {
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
  if (runtime !== null) await killRuntimeAbruptly(runtime);
  killOrphanPostmasters(tempRoot);
  rmSync(tempRoot, { recursive: true, force: true });
}

describe("embedded Postgres non-signal exit cleanup", () => {
  it(
    "releases the port and removes the ephemeral data dir after an uncaught exception",
    async () => {
      const pgPort = await freePort();
      const tempRoot = mkdtempSync(join(tmpdir(), "kintsugi-cleanup-throw-"));
      const runtime = spawnCleanupRuntime(tempRoot, pgPort);
      try {
        await waitForReady(runtime, pgPort);
        expect(ephemeralDirs(tempRoot).length).toBeGreaterThan(0);
        send(runtime, "throw");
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
      const runtime = spawnCleanupRuntime(tempRoot, pgPort);
      try {
        await waitForReady(runtime, pgPort);
        expect(ephemeralDirs(tempRoot).length).toBeGreaterThan(0);
        send(runtime, "exit");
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
      const runtime = spawnCleanupRuntime(tempRoot, pgPort, {
        KINTSUGI_DB_PATH: "",
        KINTSUGI_PG_DATA_DIR: dataDir,
      });
      try {
        await waitForReady(runtime, pgPort);
        expect(existsSync(join(dataDir, "PG_VERSION"))).toBe(true);
        send(runtime, "exit");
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
      const runtime = spawnCleanupRuntime(tempRoot, pgPort);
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
