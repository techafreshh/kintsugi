import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { createServer as createNetServer, type Server as NetServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  closeServer,
  createStartupShutdownTarget,
  DEFAULT_SERVER_CLOSE_GRACE_MS,
  installShutdownHandlers,
  type ShutdownHost,
} from "../apps/server/src/shutdown.js";
import {
  API_ENTRY,
  freePort,
  killIfRunning,
  RECEIVER_ENTRY,
  spawnRuntimeEntry,
  stopWithSignal,
  waitForHealthy,
  withTimeout,
} from "./support/spawned-runtime.js";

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

async function waitForExit(host: FakeSignalHost, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (host.exits.length === 0 && Date.now() < deadline) {
    await flushPromises();
  }
  if (host.exits.length === 0) throw new Error("host did not exit");
}

function listen(server: NetServer): Promise<number> {
  return new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      const address = server.address();
      resolveListen(typeof address === "object" && address !== null ? address.port : 0);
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

describe("startup-aware API shutdown target", () => {
  it("aborts pending startup and drains once after ready", async () => {
    const host = new FakeSignalHost();
    const target = createStartupShutdownTarget();
    const signals: string[] = [];
    let drains = 0;
    let abortEvents = 0;
    target.signal.addEventListener("abort", () => {
      abortEvents += 1;
    });
    installShutdownHandlers(target, {
      host,
      onSignal: (signal) => signals.push(signal),
    });
    expect(target.requested).toBe(false);

    host.emit("SIGTERM");
    await flushPromises();
    expect(target.requested).toBe(true);
    expect(target.signal.aborted).toBe(true);
    expect(abortEvents).toBe(1);
    expect(signals).toEqual(["SIGTERM"]);
    expect(host.exits).toEqual([]);

    host.emit("SIGINT");
    target.ready(async () => {
      drains += 1;
    });
    await waitForExit(host);
    expect(host.exits).toEqual([0]);
    expect(drains).toBe(1);
    expect(signals).toEqual(["SIGTERM"]);
  });

  it("drains immediately when ready before the signal arrives", async () => {
    const host = new FakeSignalHost();
    const target = createStartupShutdownTarget();
    let drains = 0;
    let release: () => void = () => undefined;
    target.ready(
      () =>
        new Promise<void>((resolve) => {
          drains += 1;
          release = resolve;
        }),
    );
    installShutdownHandlers(target, { host });

    host.emit("SIGINT");
    await flushPromises();
    expect(drains).toBe(1);
    expect(host.exits).toEqual([]);

    host.emit("SIGTERM");
    release();
    await waitForExit(host);
    expect(drains).toBe(1);
    expect(host.exits).toEqual([0]);
  });

  it("releases a pending signal shutdown without draining when startup fails", async () => {
    const host = new FakeSignalHost();
    const target = createStartupShutdownTarget();
    let drains = 0;
    installShutdownHandlers(target, { host });

    host.emit("SIGTERM");
    await flushPromises();
    expect(target.signal.aborted).toBe(true);
    expect(host.exits).toEqual([]);

    target.failed();
    target.ready(async () => {
      drains += 1;
    });
    await waitForExit(host);
    expect(host.exits).toEqual([0]);
    expect(drains).toBe(0);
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

describe("API entrypoint signal draining", () => {
  it("drains the v2 API entrypoint to exit 0 on SIGTERM", async () => {
    const port = await freePort();
    const artifactsDir = mkdtempSync(join(tmpdir(), "kintsugi-api-shutdown-"));
    const spawned = spawnRuntimeEntry(API_ENTRY, {
      ...cleanEnv(),
      PORT: String(port),
      KINTSUGI_ARTIFACTS_DIR: artifactsDir,
      // Deliberately passwordless and unreachable; the API does not need the DB to start.
      DATABASE_URL: "postgres://kintsugi@127.0.0.1:1/kintsugi",
    });
    try {
      await waitForHealthy(spawned, port, 10_000);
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
    "cancels a stalled demo seed and exits 0 on %s before listening",
    async (signal) => {
      let markConnected: () => void = () => undefined;
      const connected = new Promise<void>((resolveConnected) => {
        markConnected = resolveConnected;
      });
      const heldSockets = new Set<Socket>();
      const fakePostgres = createNetServer((socket) => {
        heldSockets.add(socket);
        socket.on("close", () => heldSockets.delete(socket));
        socket.on("error", () => undefined);
        markConnected();
      });
      const fakePort = await listen(fakePostgres);
      const port = await freePort();
      const artifactsDir = mkdtempSync(
        join(tmpdir(), "kintsugi-api-startup-shutdown-"),
      );
      const spawned = spawnRuntimeEntry(API_ENTRY, {
        ...cleanEnv(),
        PORT: String(port),
        KINTSUGI_ARTIFACTS_DIR: artifactsDir,
        KINTSUGI_SEED_DEMO: "1",
        DATABASE_URL: `postgres://kintsugi@127.0.0.1:${fakePort}/kintsugi`,
      });
      try {
        await withTimeout(
          connected,
          5000,
          "demo seed never connected to the fake Postgres endpoint",
        );
        const started = Date.now();
        const result = await stopWithSignal(spawned, signal, 8000);
        const elapsed = Date.now() - started;
        expect(result.code).toBe(0);
        expect(result.signal).toBeNull();
        expect(elapsed).toBeLessThan(1500);
        expect(result.logs).toContain(`kintsugi api stopping (${signal})`);
        expect(result.logs).not.toContain("kintsugi api listening");
      } finally {
        for (const socket of heldSockets) socket.destroy();
        await new Promise<void>((resolveClose) => {
          fakePostgres.close(() => resolveClose());
        });
        await killIfRunning(spawned);
        rmSync(artifactsDir, { recursive: true, force: true });
      }
    },
  );

  it.each(["SIGTERM", "SIGINT"] as const)(
    "drains the legacy receiver entrypoint to exit 0 on %s",
    async (signal) => {
      const port = await freePort();
      const spawned = spawnRuntimeEntry(RECEIVER_ENTRY, {
        ...cleanEnv(),
        PORT: String(port),
        KINTSUGI_PORT: "",
        KINTSUGI_DB_PATH: ":memory:",
      });
      try {
        await waitForHealthy(spawned, port, 10_000);
        const result = await stopWithSignal(spawned, signal, 8000);
        expect(result.code).toBe(0);
        expect(result.signal).toBeNull();
        expect(result.logs).toContain(`kintsugi receiver stopping (${signal})`);
      } finally {
        await killIfRunning(spawned);
      }
    },
    15_000,
  );
});

describe("API drain order documentation contract (issue #455)", () => {
  it("flushes telemetry between HTTP server close and queue/pool teardown in startApi", () => {
    const source = readFileSync("apps/server/src/main.ts", "utf8");
    const drainStart = source.indexOf("stopPromise = (async () => {");
    expect(drainStart).toBeGreaterThanOrEqual(0);
    const drainEnd = source.indexOf("})();", drainStart);
    expect(drainEnd).toBeGreaterThan(drainStart);
    const drain = source.slice(drainStart, drainEnd);

    const closeServerIndex = drain.indexOf("await closeServer(server)");
    const telemetryIndex = drain.indexOf("await telemetry.flush()");
    const queueStopIndex = drain.indexOf("await queue.stop()");
    const poolEndIndex = drain.indexOf("await pool.end()");
    expect(closeServerIndex).toBeGreaterThanOrEqual(0);
    expect(telemetryIndex).toBeGreaterThan(closeServerIndex);
    expect(queueStopIndex).toBeGreaterThan(telemetryIndex);
    expect(poolEndIndex).toBeGreaterThan(queueStopIndex);
  });

  it("documents the telemetry flush in the AGENTS.md main.ts drain shorthand", () => {
    const agents = readFileSync("AGENTS.md", "utf8");
    const mainRow = agents
      .split("\n")
      .find((line) => line.startsWith("| `apps/server/src/main.ts` |"));
    expect(mainRow).toBeDefined();
    expect(mainRow).toContain("server → telemetry flush → queue → pool");
    expect(agents).not.toContain("server → queue → pool");
  });
});
