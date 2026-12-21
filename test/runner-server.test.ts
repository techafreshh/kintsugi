import http from "node:http";
import { describe, expect, it } from "vitest";
import { signRunnerJobToken } from "../apps/server/src/replay/index.js";
import { runCli } from "../runner/src/cli.js";
import { createRunnerHttpServer, startRunnerServer } from "../runner/src/server.js";
import { createRunner, type Runner } from "../runner/src/runner.js";

const SECRET = "runner-server-secret";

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
    jobId: "job-server-1",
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

describe("runner HTTP server health and auth", () => {
  it("serves GET /healthz as compact {\"ok\":true}", async () => {
    const running = await startRunnerServer({ config: localConfig() });
    try {
      const response = await requestJson(`${running.url}/healthz`);
      expect(response.status).toBe(200);
      expect(response.text).toBe('{"ok":true}');
    } finally {
      await running.close();
    }
  });

  it("returns 401 for missing, tampered, and expired tokens without starting a backend", async () => {
    let starts = 0;
    const backend = {
      name: "fake",
      async start() {
        starts += 1;
        return {
          backend: "fake",
          nodeResults: [],
          mockedCalls: 0,
          violations: 0,
        };
      },
    };
    const running = await startRunnerServer({
      config: localConfig(),
      backend,
    });
    try {
      const job = jobFixture();
      const valid = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
      const missing = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ job }),
      });
      expect(missing.status).toBe(401);
      expect(missing.body).toMatchObject({ error: "unauthorized", reason: "missing_token" });

      const parts = valid.split(".");
      const tampered = `${parts[0]}.${parts[1]}.${"B".repeat(43)}`;
      const tamperedResponse = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${tampered}`,
        },
        body: JSON.stringify({ job }),
      });
      expect(tamperedResponse.status).toBe(401);
      expect(tamperedResponse.body).toMatchObject({ error: "unauthorized" });

      const expired = signRunnerJobToken(job, {
        secret: SECRET,
        ttlSeconds: -5,
      });
      const expiredResponse = await requestJson(`${running.url}/run`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-kintsugi-runner-token": expired,
        },
        body: JSON.stringify(job),
      });
      expect(expiredResponse.status).toBe(401);
      expect(expiredResponse.body).toMatchObject({ reason: "expired" });
      expect(starts).toBe(0);
    } finally {
      await running.close();
    }
  });

  it("ignores query-string tokens while preserving header auth", async () => {
    let starts = 0;
    const backend = {
      name: "fake",
      async start() {
        starts += 1;
        return {
          backend: "fake",
          nodeResults: [],
          mockedCalls: 0,
          violations: 0,
        };
      },
    };
    const running = await startRunnerServer({
      config: localConfig(),
      backend,
    });
    try {
      const job = jobFixture();
      const token = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
      const encoded = encodeURIComponent(token);
      for (const url of [
        `${running.url}/jobs?token=${encoded}`,
        `${running.url}/run?jobToken=${encoded}`,
        `${running.url}/replay?token=${encoded}`,
        `${running.url}/execute?jobToken=${encoded}`,
      ]) {
        const response = await requestJson(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ job }),
        });
        expect(response.status).toBe(401);
        expect(response.body).toEqual({
          error: "unauthorized",
          reason: "missing_token",
          status: 401,
        });
      }
      expect(starts).toBe(0);
    } finally {
      await running.close();
    }

    const authorizedServer = await startRunnerServer({ config: localConfig() });
    try {
      const job = jobFixture();
      const token = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
      const authorized = await requestJson(
        `${authorizedServer.url}/jobs?token=leaked-value`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ job }),
        },
      );
      expect(authorized.status).toBe(200);
      expect((authorized.body as Record<string, unknown>).outcome).toBe("passed");
    } finally {
      await authorizedServer.close();
    }
  });

  it("rejects a bad header token with 401 before reading an oversized body", async () => {
    const running = await startRunnerServer({
      config: localConfig({ maxBodyBytes: 200 }),
    });
    try {
      const malformed = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${'A'.repeat(20)}.${'B'.repeat(20)}.${'C'.repeat(43)}`,
        },
        body: JSON.stringify({ payload: "x".repeat(1000) }),
      });
      expect(malformed.status).toBe(401);
      expect(malformed.body).toMatchObject({ error: "unauthorized" });

      const expiredToken = signRunnerJobToken(jobFixture(), {
        secret: SECRET,
        ttlSeconds: -5,
      });
      const expired = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${expiredToken}`,
        },
        body: JSON.stringify({ payload: "x".repeat(1000) }),
      });
      expect(expired.status).toBe(401);
      expect(expired.body).toMatchObject({ reason: "expired" });
    } finally {
      await running.close();
    }
  });

  it("returns 413 immediately for a chunked oversized body without waiting for end", async () => {
    const running = await startRunnerServer({
      config: localConfig({ maxBodyBytes: 128 }),
    });
    try {
      const response = await new Promise<{ status: number; text: string }>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("413 response timed out")),
            1500,
          );
          const request = http.request(
            `${running.url}/jobs`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "transfer-encoding": "chunked",
              },
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on("data", (chunk: Buffer) => chunks.push(chunk));
              res.on("end", () => {
                clearTimeout(timer);
                request.destroy();
                resolve({
                  status: res.statusCode ?? 0,
                  text: Buffer.concat(chunks).toString("utf8"),
                });
              });
              res.on("error", reject);
            },
          );
          request.on("error", reject);
          request.write(Buffer.alloc(512, "x"));
        },
      );
      expect(response.status).toBe(413);
      expect(response.text).toContain("payload_too_large");
    } finally {
      await running.close();
    }
  });

  it("returns 400 for malformed jobs/JSON and 413 for oversized bodies", async () => {
    const running = await startRunnerServer({
      config: localConfig({ maxBodyBytes: 200 }),
    });
    try {
      const malformed = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{broken",
      });
      expect(malformed.status).toBe(400);

      const job = { workflow: 42, jobId: "bad" };
      const token = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
      const invalidJob = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ job }),
      });
      expect(invalidJob.status).toBe(400);
      expect(invalidJob.body).toMatchObject({ error: "invalid_request" });

      const oversized = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ job: { payload: "x".repeat(1000) } }),
      });
      expect(oversized.status).toBe(413);

      const unknown = await requestJson(`${running.url}/unknown`);
      expect(unknown.status).toBe(404);
    } finally {
      await running.close();
    }
  });
});

describe("runner HTTP server execution", () => {
  it("executes a valid signed job and returns outcome plus node-level results", async () => {
    const running = await startRunnerServer({ config: localConfig() });
    try {
      const job = jobFixture();
      const token = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
      const response = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ job, token }),
      });
      expect(response.status).toBe(200);
      const report = response.body as Record<string, unknown>;
      expect(report.outcome).toBe("passed");
      expect(report.violations).toBe(0);
      expect(report.mockedCalls).toBe(1);
      expect(Array.isArray(report.nodeResults)).toBe(true);
      const nodes = report.nodeResults as Array<Record<string, unknown>>;
      expect(nodes.map((node) => node.name)).toEqual(
        expect.arrayContaining(["HTTP", "Set"]),
      );
      const setNode = nodes.find((node) => node.name === "Set");
      expect(setNode?.status).toBe("success");
      expect(JSON.stringify(setNode?.output)).toContain("Ada");
      expect(report).toHaveProperty("node_results");
      expect(report).toHaveProperty("nodes");
      expect(report.cleanup).toMatchObject({ complete: true });
      expect(response.text.split("\n")).toHaveLength(1);
    } finally {
      await running.close();
    }
  });

  it("accepts detached tokens, body token envelopes, and /replay alias", async () => {
    const running = await startRunnerServer({ config: localConfig() });
    try {
      const job = jobFixture();
      const token = signRunnerJobToken(job, {
        secret: SECRET,
        detached: true,
        ttlSeconds: 300,
      });
      const response = await requestJson(`${running.url}/replay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, job }),
      });
      expect(response.status).toBe(200);
      expect((response.body as Record<string, unknown>).outcome).toBe("passed");

      const embedded = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
      const selfContained = await requestJson(`${running.url}/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(embedded),
      });
      expect(selfContained.status).toBe(200);
      expect((selfContained.body as Record<string, unknown>).outcome).toBe("passed");
    } finally {
      await running.close();
    }
  });

  it("waits for in-flight jobs and cleanup before close resolves", async () => {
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
      const token = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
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
      expect(cleaned).toBe(false);
      release();
      await closing;
      expect(closed).toBe(true);
      expect(cleaned).toBe(true);
      const response = await pendingRequest;
      expect(response.status).toBe(200);
    } finally {
      release();
      await running.close();
    }
  });

  it("reports a violation and performs no live egress for unmatched outbound URLs", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      writable: true,
      value: async () => {
        fetchCalls += 1;
        throw new Error("live egress attempted");
      },
    });
    const running = await startRunnerServer({ config: localConfig() });
    try {
      const job = jobFixture({
        workflow: {
          nodes: [
            { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
            {
              name: "HTTP",
              type: "n8n-nodes-base.httpRequest",
              parameters: {
                url: "https://unmatched.example.test/live",
                method: "GET",
              },
            },
          ],
          connections: {
            Start: { main: [[{ node: "HTTP", type: "main", index: 0 }]] },
          },
        },
        cassette: [],
      });
      const token = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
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
      expect(report.violations).toBeGreaterThan(0);
      expect(report.outcome).toBe("failed");
      expect(fetchCalls).toBe(0);
      const nodes = report.nodeResults as Array<Record<string, unknown>>;
      expect(nodes.some((node) => node.name === "HTTP" && node.status === "error")).toBe(true);
    } finally {
      await running.close();
      Object.defineProperty(globalThis, "fetch", {
        configurable: true,
        writable: true,
        value: originalFetch,
      });
    }
  });

  it("returns HTTP 200 with a canonical error report when auto fallback fails", async () => {
    const runner = createRunner({
      env: {},
      config: localConfig({ backend: "auto" }),
      dockerBackend: {
        name: "docker",
        preflight: async () => true,
        execute: async () => {
          throw new Error("docker backend crashed");
        },
      },
      localBackend: {
        name: "local",
        execute: async () => {
          throw new Error("local fallback crashed");
        },
      },
    });
    const running = await startRunnerServer({
      config: localConfig({ backend: "auto" }),
      runner,
    });
    try {
      const job = jobFixture();
      const token = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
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
      expect(report.outcome).toBe("error");
      expect(report.backend).toBe("local");
      expect(report.error).toContain("local fallback crashed");
      const logs = report.logs as Record<string, unknown>;
      expect(logs.fallback_from).toBe("docker");
      expect((report.cleanup as Record<string, unknown>).complete).toBe(true);
    } finally {
      await running.close();
    }
  });
});

describe("runner one-shot CLI", () => {
  it("prints a report and exits 0 for a valid token, and exits nonzero for auth failures", async () => {
    const job = jobFixture();
    const valid = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
    let stdout = "";
    let stderr = "";
    let runs = 0;
    const fakeRunner = {
      config: localConfig(),
      async run(input: unknown) {
        runs += 1;
        const { createRunner } = await import("../runner/src/runner.js");
        return createRunner({
          env: {},
          config: localConfig(),
                  }).run(input);
      },
    } as unknown as Runner;
    const ok = await runCli(["run", "--token", valid], {
      env: { KINTSUGI_RUNNER_TOKEN_SECRET: SECRET },
      runner: fakeRunner,
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
      stdin: async () => "",
    });
    expect(ok.exitCode).toBe(0);
    expect(runs).toBe(1);
    const report = JSON.parse(stdout) as Record<string, unknown>;
    expect(report.outcome).toBe("passed");
    expect(Array.isArray(report.nodeResults)).toBe(true);
    expect(stderr).toBe("");

    const tampered = `${valid.slice(0, -4)}AAAA`;
    stdout = "";
    stderr = "";
    const denied = await runCli(["run", "--token", tampered], {
      env: { KINTSUGI_RUNNER_TOKEN_SECRET: SECRET },
      runner: fakeRunner,
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
      stdin: async () => "",
    });
    expect(denied.exitCode).not.toBe(0);
    expect(runs).toBe(1);
    expect(stdout).toContain("401");
    expect(stdout).not.toContain("outcome");

    const expired = signRunnerJobToken(job, {
      secret: SECRET,
      ttlSeconds: -1,
    });
    stdout = "";
    const expiredOutcome = await runCli(["run", "--token", expired], {
      env: { KINTSUGI_RUNNER_TOKEN_SECRET: SECRET },
      runner: fakeRunner,
      stdout: (text) => {
        stdout += text;
      },
      stdin: async () => "",
    });
    expect(expiredOutcome.exitCode).not.toBe(0);
    expect(runs).toBe(1);
    expect(stdout).toContain("401");
  });

  it("accepts detached tokens with a --job body and stdin envelopes", async () => {
    const job = jobFixture();
    const detached = signRunnerJobToken(job, {
      secret: SECRET,
      detached: true,
      ttlSeconds: 300,
    });
    let stdout = "";
    const result = await runCli(
      ["run", "--token", detached, "--job", JSON.stringify(job)],
      {
        env: { KINTSUGI_RUNNER_TOKEN_SECRET: SECRET, KINTSUGI_RUNNER_BACKEND: "local" },
        stdout: (text) => {
          stdout += text;
        },
        stdin: async () => "",
      },
    );
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ outcome: "passed" });

    const embedded = signRunnerJobToken(job, { secret: SECRET, ttlSeconds: 300 });
    let stdinStdout = "";
    const stdinResult = await runCli(["run"], {
      env: { KINTSUGI_RUNNER_TOKEN_SECRET: SECRET, KINTSUGI_RUNNER_BACKEND: "local" },
      stdout: (text) => {
        stdinStdout += text;
      },
      stdin: async () => JSON.stringify({ token: embedded, job }),
    });
    expect(stdinResult.exitCode).toBe(0);
    expect(JSON.parse(stdinStdout)).toMatchObject({ outcome: "passed" });
  });

  it("exposes a factory that keeps runner config separate from route composition", () => {
    const { config } = createRunnerHttpServer({ config: localConfig() });
    expect(config.port).toBe(0);
    expect(config.maxBodyBytes).toBe(1_048_576);
  });
});
