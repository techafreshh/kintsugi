import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../apps/server/src/app.js";
import type { ArtifactReader } from "../apps/server/src/api/artifacts.js";
import type {
  ArtifactStore,
  OpenArtifact,
} from "../apps/server/src/artifacts/index.js";
import type {
  AuthContext,
  AuthService,
} from "../apps/server/src/auth/service.js";
import {
  createLogger,
  type Logger,
} from "../apps/server/src/logging/index.js";
import {
  createTelemetry,
  startHttpTrace,
  type SpanRecord,
} from "../apps/server/src/tracing/index.js";

const ARTIFACT_TENANT = "11111111-1111-4111-8111-111111111111";
const ARTIFACT_TOKEN = "artifact-token";

function captureLogger(service = "api"): {
  logger: Logger;
  out: string[];
  err: string[];
  records(): Array<Record<string, unknown>>;
} {
  const out: string[] = [];
  const err: string[] = [];
  const logger = createLogger({
    service,
    sinks: {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
    now: () => new Date("2026-03-10T09:10:00.000Z"),
  });
  return {
    logger,
    out,
    err,
    records: () =>
      [...out, ...err].map(
        (line) => JSON.parse(line) as Record<string, unknown>,
      ),
  };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function artifactAuth(): AuthService {
  const context: AuthContext = {
    tenantId: ARTIFACT_TENANT,
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    role: "owner",
  };
  return {
    login: async () => null,
    verifySession: async (token) =>
      token === ARTIFACT_TOKEN ? context : null,
    logout: async () => undefined,
  };
}

function artifactReader(stream: Readable, size: number): ArtifactReader {
  const key = `tenant/${ARTIFACT_TENANT}/artifact-1`;
  const opened: OpenArtifact = {
    id: "artifact-1",
    key,
    objectKey: key,
    tenantId: ARTIFACT_TENANT,
    size,
    contentType: "application/octet-stream",
    createdAt: "2026-03-10T09:10:00.000Z",
    stream: stream as unknown as OpenArtifact["stream"],
  };
  return { open: () => opened };
}

describe("streaming artifact tracing", () => {
  it("holds the artifact span and request log until the streamed body completes", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    let clock = 1_000_000;
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      now: () => clock,
      onSpan: (record) => emitted.push(record),
    });
    const gate = deferred();
    const firstChunk = Buffer.from("first-chunk-");
    const lastChunk = Buffer.from("second-chunk");
    const source = Readable.from(
      (async function* () {
        yield firstChunk;
        await gate.promise;
        yield lastChunk;
      })(),
    );
    const reader = artifactReader(
      source,
      firstChunk.length + lastChunk.length,
    );
    const app = createApp({
      auth: artifactAuth(),
      artifacts: reader as unknown as ArtifactStore,
      logger: captured.logger,
      telemetry,
    });
    const response = await app.request("/api/artifacts/artifact-1", {
      headers: { cookie: `kintsugi_session=${ARTIFACT_TOKEN}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(
      "application/octet-stream",
    );
    expect(response.headers.get("content-length")).toBe(
      String(firstChunk.length + lastChunk.length),
    );
    expect(response.headers.get("x-trace-id")).toMatch(/^[0-9a-f]{32}$/);
    const body = response.body!.getReader();
    const first = await body.read();
    expect(Buffer.from(first.value ?? []).toString("utf8")).toBe(
      "first-chunk-",
    );
    expect(emitted).toHaveLength(0);
    expect(
      captured.records().filter((record) => record.msg === "http.request"),
    ).toHaveLength(0);

    clock = 1_000_500;
    gate.resolve();
    const chunks = [Buffer.from(first.value ?? [])];
    for (;;) {
      const next = await body.read();
      if (next.done) break;
      chunks.push(Buffer.from(next.value));
    }
    expect(Buffer.concat(chunks).toString("utf8")).toBe(
      "first-chunk-second-chunk",
    );
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      name: "GET /api/artifacts/artifact-1",
      kind: "server",
      status: { code: "unset" },
      attributes: { "http.response.status_code": 200 },
    });
    expect(emitted[0]?.startTimeUnixNano).toBe("1000000000000");
    expect(emitted[0]?.endTimeUnixNano).toBe("1000500000000");
    const requestLogs = captured
      .records()
      .filter((record) => record.msg === "http.request");
    expect(requestLogs).toHaveLength(1);
    expect(requestLogs[0]).toMatchObject({
      level: "info",
      method: "GET",
      path: "/api/artifacts/artifact-1",
      status: 200,
    });
  });

  it("completes the artifact span once when the client cancels mid-stream", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const source = new Readable({ read() {} });
    source.push(Buffer.from("partial"));
    const app = createApp({
      auth: artifactAuth(),
      artifacts: artifactReader(source, 1024) as unknown as ArtifactStore,
      logger: captured.logger,
      telemetry,
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      const response = await app.request("/api/artifacts/artifact-1", {
        headers: { cookie: `kintsugi_session=${ARTIFACT_TOKEN}` },
      });
      expect(response.status).toBe(200);
      const body = response.body!.getReader();
      const first = await body.read();
      expect(Buffer.from(first.value ?? []).toString("utf8")).toBe("partial");
      expect(emitted).toHaveLength(0);
      await body.cancel("client aborted");
      await Promise.resolve();
      expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject({
        name: "GET /api/artifacts/artifact-1",
        status: { code: "unset" },
        attributes: { "http.response.status_code": 200 },
      });
      expect(
        captured.records().filter((record) => record.msg === "http.request"),
      ).toHaveLength(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("finalizes HEAD artifact requests immediately without holding the discarded body", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const gate = deferred();
    const source = Readable.from(
      (async function* () {
        yield Buffer.from("partial");
        await gate.promise;
      })(),
    );
    try {
      const app = createApp({
        auth: artifactAuth(),
        artifacts: artifactReader(source, 1024) as unknown as ArtifactStore,
        logger: captured.logger,
        telemetry,
      });
      const response = await app.request("/api/artifacts/artifact-1", {
        method: "HEAD",
        headers: { cookie: `kintsugi_session=${ARTIFACT_TOKEN}` },
      });
      expect(response.status).toBe(200);
      expect(response.body).toBeNull();
      expect(response.headers.get("content-type")).toContain(
        "application/octet-stream",
      );
      expect(response.headers.get("content-length")).toBe("1024");
      expect(response.headers.get("x-trace-id")).toMatch(/^[0-9a-f]{32}$/);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject({
        name: "HEAD /api/artifacts/artifact-1",
        kind: "server",
        status: { code: "unset" },
        attributes: { "http.response.status_code": 200 },
      });
      const requestLogs = captured
        .records()
        .filter((record) => record.msg === "http.request");
      expect(requestLogs).toHaveLength(1);
      expect(requestLogs[0]).toMatchObject({
        level: "info",
        method: "HEAD",
        path: "/api/artifacts/artifact-1",
        status: 200,
      });
    } finally {
      gate.resolve();
      source.destroy();
    }
  });

  it("marks a failed streamed body as a span error without changing its status", async () => {
    const captured = captureLogger("api");
    const emitted: SpanRecord[] = [];
    const telemetry = createTelemetry({
      env: {},
      serviceName: "api",
      onSpan: (record) => emitted.push(record),
    });
    const trace = startHttpTrace(
      telemetry,
      { method: "GET", path: "/api/artifacts/broken", headers: {} },
      captured.logger,
    );
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("partial"));
        controller.error(new Error("stream failed"));
      },
    });
    const response = await trace.run(
      () => new Response(broken, { status: 206, headers: { "x-test": "1" } }),
      (result) => result.status,
      { holdUntilBodyComplete: () => true },
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("x-test")).toBe("1");
    await expect(response.text()).rejects.toThrow();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      status: { code: "error", message: "response_body_failed" },
      attributes: { "http.response.status_code": 206 },
    });
    const requestLogs = captured
      .records()
      .filter((record) => record.msg === "http.request");
    expect(requestLogs).toHaveLength(1);
    expect(requestLogs[0]).toMatchObject({ level: "info", status: 206 });
  });
});
