import { createHmac } from "node:crypto";
import http from "node:http";
import { describe, expect, it } from "vitest";
import type {
  CommandOptions,
  CommandResult,
  CommandRunner,
} from "../runner/src/command-runner.js";
import { startRunnerServer } from "../runner/src/server.js";
import {
  installShutdownHandlers,
  type ShutdownHost,
} from "../runner/src/shutdown.js";

const SECRET = "shutdown-test-secret";

function base64url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function signJob(
  secret: string,
  job: unknown,
  options: { ttlSeconds?: number } = {},
): string {
  const now = Math.floor(Date.now() / 1000);
  const ttl = options.ttlSeconds ?? 300;
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iat: now, exp: now + ttl, job }));
  const signature = createHmac("sha256", secret)
    .update(`${header}.${payload}`, "utf8")
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

function requestJson(
  url: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): Promise<{ status: number; body: unknown; text: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      url,
      {
        method: options.method ?? "GET",
        headers: {
          ...(options.body !== undefined
            ? { "content-length": String(Buffer.byteLength(options.body)) }
            : {}),
          ...(options.headers ?? {}),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let body: unknown = text;
          try {
            body = JSON.parse(text) as unknown;
          } catch {
            // Leave non-JSON bodies as text for assertions.
          }
          resolve({ status: response.statusCode ?? 0, body, text });
        });
        response.on("error", reject);
      },
    );
    request.on("error", reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

function localConfig(overrides: Record<string, unknown> = {}) {
  return {
    port: 0,
    host: "127.0.0.1",
    tokenSecret: SECRET,
    backend: "local" as const,
    dockerBin: "docker",
    n8nImage: "n8nio/n8n:latest",
    cpuLimit: 1,
    memoryMb: 512,
    timeoutMs: 5000,
    pidsLimit: 128,
    maxBodyBytes: 1_048_576,
    proxyPort: 18080,
    ...overrides,
  };
}

function jobFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    jobId: "job-shutdown-1",
    workflow: {
      nodes: [
        { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
        {
          name: "HTTP",
          type: "n8n-nodes-base.httpRequest",
          parameters: { url: "https://api.example.test/users", method: "GET" },
        },
        {
          name: "Set",
          type: "n8n-nodes-base.set",
          parameters: { userName: "={{ $json.name }}" },
        },
      ],
      connections: {
        Start: { main: [[{ node: "HTTP", type: "main", index: 0 }]] },
        HTTP: { main: [[{ node: "Set", type: "main", index: 0 }]] },
      },
    },
    payload: { requestId: "req-1" },
    cassette: [
      {
        request: { method: "GET", url: "https://api.example.test/users" },
        response: { status: 200, body: { name: "Ada" } },
      },
    ],
    assertions: [
      { name: "failing_node_succeeds" },
      { name: "zero_live_outbound_calls" },
      { name: "expected_downstream_call_counts" },
      { name: "output_shape" },
      { name: "timeout" },
    ],
    limits: { timeoutMs: 3000 },
    ...overrides,
  };
}

async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

describe("runner HTTP server smoke and graceful close", () => {
  it("serves /healthz and a signed local job", async () => {
    const running = await startRunnerServer({ config: localConfig() });
    try {
      const health = await requestJson(`${running.url}/healthz`);
      expect(health.status).toBe(200);
      expect(health.text).toBe('{"ok":true}');

      const job = jobFixture();
      const token = signJob(SECRET, job);
      const response = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ job }),
      });
      expect(response.status).toBe(200);
      const report = response.body as Record<string, unknown>;
      expect(report.outcome).toBe("passed");
      expect(report.violations).toBe(0);
      expect(report.mockedCalls).toBe(1);
      expect(report).toHaveProperty("nodeResults");
      expect(report).toHaveProperty("node_results");
      expect(report.cleanup).toMatchObject({ complete: true });
    } finally {
      await running.close();
    }
  });

  it("waits for an in-flight job and cleanup before close resolves", async () => {
    let entered: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let cleaned = false;
    const backend = {
      name: "delayed",
      async execute() {
        entered();
        await gate;
        cleaned = true;
        return {
          backend: "delayed",
          nodeResults: [],
          mockedCalls: 0,
          violations: 0,
          calls: [],
          violationRecords: [],
          cleanup: { containersRemoved: 1, tempFilesRemoved: true, complete: true },
        };
      },
    };
    const running = await startRunnerServer({
      config: localConfig(),
      backend,
    });
    try {
      const job = jobFixture();
      const token = signJob(SECRET, job);
      const pendingRequest = requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ job }),
      });
      await started;

      let closed = false;
      const closing = running.close().then(() => {
        closed = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(running.server.listening).toBe(false);
      expect(closed).toBe(false);
      expect(cleaned).toBe(false);

      release();
      await closing;
      expect(closed).toBe(true);
      expect(cleaned).toBe(true);
      const response = await pendingRequest;
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        outcome: "passed",
        cleanup: { complete: true },
      });
    } finally {
      release();
      await running.close();
    }
  });

  it("runs Docker rm -f cleanup before close resolves for an in-flight job", async () => {
    const commands: string[][] = [];
    let entered: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const commandRunner: CommandRunner = {
      async run(
        _command: string,
        args: string[],
        _options?: CommandOptions,
      ): Promise<CommandResult> {
        commands.push(args);
        const ok = (stdout = ""): CommandResult => ({
          code: 0,
          stdout,
          stderr: "",
          timedOut: false,
          killed: false,
        });
        if (args[0] === "run") return ok("container-id\n");
        if (args[0] === "rm") return ok();
        if (args[0] === "exec") {
          const joined = args.join(" ");
          if (joined.includes("__report")) {
            return ok(
              JSON.stringify({
                mockedCalls: 0,
                violations: 0,
                calls: [],
                violationRecords: [],
              }),
            );
          }
          if (joined.includes("n8n execute")) {
            entered();
            await gate;
            return ok(JSON.stringify({ data: { resultData: { runData: {} } } }));
          }
        }
        return ok();
      },
    };
    const running = await startRunnerServer({
      config: localConfig({ backend: "docker" }),
      commandRunner,
    });
    try {
      const job = jobFixture();
      const token = signJob(SECRET, job);
      const pendingRequest = requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ job }),
      });
      await started;

      let closed = false;
      const closing = running.close().then(() => {
        closed = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(closed).toBe(false);
      expect(commands.filter((args) => args[0] === "rm")).toHaveLength(0);

      release();
      await closing;
      expect(closed).toBe(true);
      const rmCommands = commands.filter((args) => args[0] === "rm");
      expect(rmCommands).toHaveLength(1);
      expect(rmCommands[0]).toEqual(["rm", "-f", expect.stringMatching(/^kintsugi-n8n-/)]);
      const response = await pendingRequest;
      expect(response.status).toBe(200);
      expect((response.body as Record<string, unknown>).cleanup).toMatchObject({
        complete: true,
        containerRemoved: true,
        tempFilesRemoved: true,
      });
    } finally {
      release();
      await running.close();
    }
  });
});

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

describe("runner shutdown signal policy", () => {
  it("drains once on repeated signals and exits 0 only after close resolves", async () => {
    const host = new FakeSignalHost();
    const errors: unknown[] = [];
    let closeCalls = 0;
    let release: () => void = () => undefined;
    const target = {
      close(): Promise<void> {
        closeCalls += 1;
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    };
    installShutdownHandlers(target, {
      host,
      onError: (error) => errors.push(error),
    });
    expect(host.listeners.get("SIGINT")).toHaveLength(1);
    expect(host.listeners.get("SIGTERM")).toHaveLength(1);

    host.emit("SIGTERM");
    host.emit("SIGTERM");
    host.emit("SIGINT");
    await flushPromises();
    expect(closeCalls).toBe(1);
    expect(host.exits).toEqual([]);
    expect(errors).toEqual([]);

    release();
    await flushPromises();
    expect(host.exits).toEqual([0]);
    expect(errors).toEqual([]);
  });

  it("reports close failures and exits 1", async () => {
    const host = new FakeSignalHost();
    const errors: unknown[] = [];
    const failure = new Error("drain failed");
    installShutdownHandlers(
      {
        close: () => Promise.reject(failure),
      },
      {
        host,
        onError: (error) => errors.push(error),
      },
    );

    host.emit("SIGINT");
    await flushPromises();
    expect(errors).toEqual([failure]);
    expect(host.exits).toEqual([1]);
  });
});
