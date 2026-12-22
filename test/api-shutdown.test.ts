import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  closeServer,
  DEFAULT_SERVER_CLOSE_GRACE_MS,
  installShutdownHandlers,
  type ShutdownHost,
} from "../apps/server/src/shutdown.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const LOADER_URL = pathToFileURL(resolve(REPO_ROOT, "eval/loader.mjs")).href;
const API_ENTRY = resolve(REPO_ROOT, "apps/server/src/main.ts");
const RECEIVER_ENTRY = resolve(REPO_ROOT, "src/receiver/app.ts");

class FakeSignalHost implements ShutdownHost {
  readonly listeners = new Map<string, Array<() => void>>();
  readonly exits: number[] = [];

  on(signal: "SIGINT" | "SIGTERM", listener: () => void): this {
    const existing = this.listeners.get(signal) ?? [];
    existing.push(listener);
    this.listeners.set(signal, existing);
    return this;
  }

  exit(code: number): void {
    this.exits.push(code);
  }

  emit(signal: "SIGINT" | "SIGTERM"): void {
    for (const listener of [...(this.listeners.get(signal) ?? [])]) listener();
  }
}

function flushPromises(): Promise<void> {
  return new Promise((resolveFlush) => setTimeout(resolveFlush, 0));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolvePromise(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        rejectPromise(error);
      },
    );
  });
}

function listen(server: http.Server): Promise<number> {
  return new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      const address = server.address();
      resolveListen(typeof address === "object" && address !== null ? address.port : 0);
    });
  });
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createNetServer();
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close((error) => (error ? rejectPort(error) : resolvePort(port)));
    });
  });
}

describe("v2 API shutdown signal policy", () => {
  it("registers one listener per signal and drains once on repeated signals", async () => {
    const host = new FakeSignalHost();
    const errors: unknown[] = [];
    const signals: string[] = [];
    let closeCalls = 0;
    let release: () => void = () => undefined;
    installShutdownHandlers(
      {
        close(): Promise<void> {
          closeCalls += 1;
          return new Promise<void>((resolveClose) => {
            release = resolveClose;
          });
        },
      },
      {
        host,
        onSignal: (signal) => signals.push(signal),
        onError: (error) => errors.push(error),
      },
    );
    expect(host.listeners.get("SIGINT")).toHaveLength(1);
    expect(host.listeners.get("SIGTERM")).toHaveLength(1);

    host.emit("SIGTERM");
    host.emit("SIGINT");
    host.emit("SIGTERM");
    await flushPromises();
    expect(closeCalls).toBe(1);
    expect(signals).toEqual(["SIGTERM"]);
    expect(host.exits).toEqual([]);
    expect(errors).toEqual([]);

    release();
    await flushPromises();
    expect(host.exits).toEqual([0]);
    expect(errors).toEqual([]);
  });

  it("reports rejected drains through onError and exits 1", async () => {
    const host = new FakeSignalHost();
    const errors: unknown[] = [];
    const failure = new Error("drain failed");
    installShutdownHandlers(
      { close: () => Promise.reject(failure) },
      { host, onError: (error) => errors.push(error) },
    );

    host.emit("SIGINT");
    await flushPromises();
    expect(errors).toEqual([failure]);
    expect(host.exits).toEqual([1]);
  });

  it("reports synchronous close throws through onError and exits 1", async () => {
    const host = new FakeSignalHost();
    const errors: unknown[] = [];
    const failure = new Error("sync drain failed");
    installShutdownHandlers(
      {
        close(): Promise<void> {
          throw failure;
        },
      },
      { host, onError: (error) => errors.push(error) },
    );

    host.emit("SIGTERM");
    await flushPromises();
    expect(errors).toEqual([failure]);
    expect(host.exits).toEqual([1]);
  });
});

describe("bounded HTTP server close", () => {
  it("uses a 2000ms default grace", () => {
    expect(DEFAULT_SERVER_CLOSE_GRACE_MS).toBe(2000);
  });

  it("closes promptly with an idle keep-alive socket", async () => {
    const server = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.end("ok");
    });
    const port = await listen(server);
    const agent = new http.Agent({ keepAlive: true });
    try {
      await new Promise<void>((resolveRequest, rejectRequest) => {
        const request = http.get({ host: "127.0.0.1", port, path: "/", agent }, (response) => {
          response.resume();
          response.once("end", () => resolveRequest());
        });
        request.once("error", rejectRequest);
      });
      const started = Date.now();
      await withTimeout(
        closeServer(server, { graceMs: 5000 }),
        1500,
        "closeServer hung on an idle keep-alive socket",
      );
      expect(Date.now() - started).toBeLessThan(1000);
    } finally {
      agent.destroy();
      server.close();
    }
  });

  it("force-closes a held request after the configured grace", async () => {
    let markReceived: () => void = () => undefined;
    const received = new Promise<void>((resolveReceived) => {
      markReceived = resolveReceived;
    });
    const server = http.createServer(() => {
      markReceived();
    });
    const port = await listen(server);
    const request = http.get({ host: "127.0.0.1", port, path: "/" });
    request.on("error", () => undefined);
    try {
      await withTimeout(received, 1500, "held request never reached the server");
      const started = Date.now();
      await withTimeout(
        closeServer(server, { graceMs: 60 }),
        1500,
        "closeServer did not force-close the held request",
      );
      const elapsed = Date.now() - started;
      expect(elapsed).toBeGreaterThanOrEqual(40);
      expect(elapsed).toBeLessThan(1000);
    } finally {
      request.destroy();
      server.closeAllConnections();
      server.close();
    }
  });
});

interface SpawnedEntry {
  child: ChildProcess;
  logs(): string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

function cleanEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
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
    KINTSUGI_ENCRYPTION_KEY: "",
    KINTSUGI_ENCRYPTION_KEY_ID: "",
    DASHBOARD_TOKEN: "",
  };
}

function spawnEntry(entry: string, env: NodeJS.ProcessEnv): SpawnedEntry {
  const child = spawn(
    process.execPath,
    ["--experimental-transform-types", "--no-warnings", "--import", LOADER_URL, entry],
    { cwd: REPO_ROOT, env, stdio: ["ignore", "pipe", "pipe"] },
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

async function waitForHealthy(spawned: SpawnedEntry, port: number): Promise<void> {
  const url = `http://127.0.0.1:${port}/healthz`;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (spawned.child.exitCode !== null || spawned.child.signalCode !== null) {
      throw new Error(`entrypoint exited before becoming ready:\n${spawned.logs()}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      const body = (await response.json()) as { ok?: boolean };
      if (response.status === 200 && body.ok === true) return;
    } catch {
      // Server is not listening yet.
    }
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${url}:\n${spawned.logs()}`);
}

async function stopWithSignal(
  spawned: SpawnedEntry,
  signal: NodeJS.Signals,
  budgetMs: number,
): Promise<{ code: number | null; signal: NodeJS.Signals | null; logs: string }> {
  spawned.child.kill(signal);
  try {
    const exit = await withTimeout(
      spawned.exited,
      budgetMs,
      `entrypoint did not exit within ${budgetMs}ms`,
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

async function killIfRunning(spawned: SpawnedEntry): Promise<void> {
  if (spawned.child.exitCode === null && spawned.child.signalCode === null) {
    spawned.child.kill("SIGKILL");
    await spawned.exited.catch(() => undefined);
  }
}

describe("API entrypoint signal draining", () => {
  it("drains the v2 API entrypoint to exit 0 on SIGTERM", async () => {
    const port = await freePort();
    const artifactsDir = mkdtempSync(join(tmpdir(), "kintsugi-api-shutdown-"));
    const spawned = spawnEntry(API_ENTRY, {
      ...cleanEnv(),
      PORT: String(port),
      KINTSUGI_ARTIFACTS_DIR: artifactsDir,
      // Deliberately passwordless and unreachable; the API does not need the DB to start.
      DATABASE_URL: "postgres://kintsugi@127.0.0.1:1/kintsugi",
    });
    try {
      await waitForHealthy(spawned, port);
      const metrics = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(metrics.status).toBe(200);
      expect(metrics.headers.get("content-type")).toBe(
        "text/plain; version=0.0.4; charset=utf-8",
      );
      expect(await metrics.text()).toContain(
        "# TYPE kintsugi_http_requests_total counter",
      );
      const result = await stopWithSignal(spawned, "SIGTERM", 8000);
      expect(result.code).toBe(0);
      expect(result.signal).toBeNull();
      expect(result.logs).toContain("kintsugi api stopping (SIGTERM)");
    } finally {
      await killIfRunning(spawned);
      rmSync(artifactsDir, { recursive: true, force: true });
    }
  });

  it.each(["SIGTERM", "SIGINT"] as const)(
    "drains the legacy receiver entrypoint to exit 0 on %s",
    async (signal) => {
      const port = await freePort();
      const spawned = spawnEntry(RECEIVER_ENTRY, {
        ...cleanEnv(),
        PORT: String(port),
        KINTSUGI_PORT: "",
        KINTSUGI_DB_PATH: ":memory:",
      });
      try {
        await waitForHealthy(spawned, port);
        const result = await stopWithSignal(spawned, signal, 8000);
        expect(result.code).toBe(0);
        expect(result.signal).toBeNull();
        expect(result.logs).toContain(`kintsugi receiver stopping (${signal})`);
      } finally {
        await killIfRunning(spawned);
      }
    },
  );
});
