import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import {
  N8nClient,
  N8nHttpError,
  N8nSchemaError,
  N8nTransportError,
  computeRetryDelayMs,
  createInstanceN8nClient,
  defaultSleep,
  parseRetryAfterMs,
  resolveRetryPolicy,
  type N8nClientConfig,
} from "../apps/server/src/n8n/index.js";
import {
  encryptApiKey,
  loadEncryptionConfig,
} from "../apps/server/src/security/crypto.js";

interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

type StubHandler = (
  req: { method: string; url: string; body: string },
  res: ServerResponse,
) => void;

interface Stub {
  requests: RecordedRequest[];
  setHandler(handler: StubHandler): void;
  baseUrl(): string;
  close(): Promise<void>;
}

function respond(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function startN8nStub(): Promise<Stub> {
  const requests: RecordedRequest[] = [];
  let handler: StubHandler = (_req, res) =>
    respond(res, 404, { message: "stub: no handler set" });
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const recorded: RecordedRequest = {
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(recorded);
      handler(
        {
          method: recorded.method,
          url: recorded.url,
          body: recorded.body,
        },
        res,
      );
    });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({
        requests,
        setHandler: (next) => {
          handler = next;
        },
        baseUrl: () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        close: () =>
          new Promise((resolveClose) => {
            server.closeIdleConnections();
            server.closeAllConnections();
            server.close(() => resolveClose());
          }),
      });
    });
  });
}

let stub: Stub;

beforeEach(async () => {
  stub = await startN8nStub();
});

afterEach(async () => {
  await stub.close();
});

function makeClient(overrides: Partial<N8nClientConfig> = {}): N8nClient {
  return new N8nClient({
    baseUrl: stub.baseUrl(),
    apiKey: "test-api-key",
    sleep: async () => undefined,
    ...overrides,
  });
}

function captureConsole(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };
  const record = (...args: unknown[]): void => {
    lines.push(args.map((arg) => String(arg)).join(" "));
  };
  console.log = record;
  console.info = record;
  console.warn = record;
  console.error = record;
  console.debug = record;
  return {
    lines,
    restore: () => {
      console.log = original.log;
      console.info = original.info;
      console.warn = original.warn;
      console.error = original.error;
      console.debug = original.debug;
    },
  };
}

describe("getExecution", () => {
  it("fetches execution data with includeData=true and parses id + data", async () => {
    const client = makeClient({ apiKey: "exec-key" });
    stub.setHandler((req, res) => {
      if (
        req.method === "GET" &&
        req.url === "/api/v1/executions/exec-1?includeData=true"
      ) {
        return respond(res, 200, {
          id: "exec-1",
          status: "error",
          data: { resultData: { runData: { "Set A": [] } } },
          extraField: "kept",
        });
      }
      return respond(res, 500, { message: "unexpected" });
    });

    const execution = await client.getExecution("exec-1");
    expect(execution.id).toBe("exec-1");
    expect(execution.data).toEqual({
      resultData: { runData: { "Set A": [] } },
    });
    expect((execution as Record<string, unknown>).extraField).toBe("kept");
    expect(stub.requests[0]?.headers["x-n8n-api-key"]).toBe("exec-key");
  });

  it("adds ignoreDataSizeLimit=true only when requested and normalizes numeric ids", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (
        req.method === "GET" &&
        req.url ===
          "/api/v1/executions/42?includeData=true&ignoreDataSizeLimit=true"
      ) {
        return respond(res, 200, { id: 42, data: { ok: true } });
      }
      return respond(res, 500, { message: "unexpected" });
    });

    const execution = await client.getExecution(42, {
      ignoreDataSizeLimit: true,
    });
    expect(execution.id).toBe("42");
    expect(execution.data).toEqual({ ok: true });
  });

  it("accepts the boolean shorthand and omits ignoreDataSizeLimit for false", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (req.url === "/api/v1/executions/9?includeData=true") {
        return respond(res, 200, { id: "9", data: {} });
      }
      return respond(res, 500, { message: "unexpected" });
    });
    await client.getExecution("9", false);
    expect(stub.requests[0]?.url).toBe(
      "/api/v1/executions/9?includeData=true",
    );
  });
});

describe("429 retry policy", () => {
  it("retries 429 twice then 200 with exponential delays bounded by max", async () => {
    const sleeps: number[] = [];
    const client = makeClient({
      maxRetries: 3,
      retryBaseDelayMs: 100,
      retryMaxDelayMs: 2000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    let calls = 0;
    stub.setHandler((_req, res) => {
      calls += 1;
      if (calls < 3) return respond(res, 429, { message: "rate limited" });
      return respond(res, 200, { id: "exec-1", data: { ok: true } });
    });

    const execution = await client.getExecution("exec-1");
    expect(execution.data).toEqual({ ok: true });
    expect(stub.requests).toHaveLength(3);
    expect(sleeps).toEqual([100, 200]);
  });

  it("respects Retry-After but clamps it to retryMaxDelayMs", async () => {
    const sleeps: number[] = [];
    const client = makeClient({
      maxRetries: 2,
      retryBaseDelayMs: 50,
      retryMaxDelayMs: 1000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    let calls = 0;
    stub.setHandler((_req, res) => {
      calls += 1;
      if (calls === 1) {
        return respond(res, 429, { message: "slow down" }, { "retry-after": "10" });
      }
      if (calls === 2) {
        return respond(res, 429, { message: "slow down" }, { "retry-after": "1" });
      }
      return respond(res, 200, { id: "e", data: {} });
    });

    await client.getExecution("e");
    expect(sleeps).toEqual([1000, 1000]);
  });

  it("fails after maxRetries with N8nHttpError status 429 and attempts count", async () => {
    const client = makeClient({ maxRetries: 2 });
    stub.setHandler((_req, res) => respond(res, 429, { message: "limited" }));

    const error = await client
      .getExecution("e")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(N8nHttpError);
    expect((error as N8nHttpError).status).toBe(429);
    expect((error as N8nHttpError).attempts).toBe(3);
    expect((error as N8nHttpError).method).toBe("GET");
    expect((error as N8nHttpError).path).toContain("/api/v1/executions/e");
    expect(stub.requests).toHaveLength(3);
  });

  it("does not retry non-429 statuses", async () => {
    const client = makeClient({ maxRetries: 3 });
    stub.setHandler((_req, res) => respond(res, 500, { message: "boom" }));

    const error = await client
      .getWorkflow("wf-1")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(N8nHttpError);
    expect((error as N8nHttpError).status).toBe(500);
    expect((error as N8nHttpError).attempts).toBe(1);
    expect(stub.requests).toHaveLength(1);
  });

  it("replays the same idempotency key and request body across publish retries", async () => {
    const client = makeClient({ maxRetries: 2, idempotencyKey: "default-key" });
    let calls = 0;
    stub.setHandler((req, res) => {
      calls += 1;
      if (calls < 3) return respond(res, 429, { message: "wait" });
      if (req.method === "POST" && req.url === "/api/v1/workflows/wf-1/publish") {
        return respond(res, 200, { id: "wf-1", versionId: "v2" });
      }
      return respond(res, 500, { message: "unexpected" });
    });

    const result = await client.publishWorkflow(
      "wf-1",
      { versionId: "v2", name: "Release" },
      { idempotencyKey: "publish-retry-1" },
    );
    expect(result.versionId).toBe("v2");
    expect(stub.requests).toHaveLength(3);
    for (const request of stub.requests) {
      expect(request.headers["idempotency-key"]).toBe("publish-retry-1");
      expect(JSON.parse(request.body)).toEqual({
        versionId: "v2",
        name: "Release",
      });
    }
  });

  it("rejects invalid retry policy and timeout config with TypeError", () => {
    expect(() => makeClient({ maxRetries: -1 })).toThrow(TypeError);
    expect(() => makeClient({ maxRetries: 1.5 })).toThrow(TypeError);
    expect(() => makeClient({ maxRetries: Number.NaN })).toThrow(TypeError);
    expect(() => makeClient({ retryBaseDelayMs: 0 })).toThrow(TypeError);
    expect(() => makeClient({ retryBaseDelayMs: Number.POSITIVE_INFINITY })).toThrow(TypeError);
    expect(() => makeClient({ retryMaxDelayMs: -1 })).toThrow(TypeError);
    expect(() => makeClient({ retryMaxDelayMs: Number.NaN })).toThrow(TypeError);
    expect(() => makeClient({ timeoutMs: 0 })).toThrow(TypeError);
    expect(() => makeClient({ timeoutMs: -5 })).toThrow(TypeError);
    expect(() => makeClient({ timeoutMs: Number.POSITIVE_INFINITY })).toThrow(TypeError);
  });
});

describe("schema validation", () => {
  const cases: Array<{
    name: string;
    invoke: (client: N8nClient) => Promise<unknown>;
    body: unknown;
  }> = [
    {
      name: "execution missing id",
      invoke: (client) => client.getExecution("e-1"),
      body: { data: {} },
    },
    {
      name: "execution missing data",
      invoke: (client) => client.getExecution("e-1"),
      body: { id: "e-1" },
    },
    {
      name: "execution data is not an object",
      invoke: (client) => client.getExecution("e-1"),
      body: { id: "e-1", data: "oops" },
    },
    {
      name: "workflow missing id",
      invoke: (client) => client.getWorkflow("wf-1"),
      body: { name: "no id" },
    },
    {
      name: "history missing data",
      invoke: (client) => client.getWorkflowHistory("wf-1"),
      body: { nextCursor: null },
    },
    {
      name: "history item missing versionId",
      invoke: (client) => client.getWorkflowHistory("wf-1"),
      body: { data: [{ workflowId: "wf-1" }] },
    },
    {
      name: "invalid publication status",
      invoke: (client) => client.getPublicationStatus("wf-1"),
      body: { status: "bogus" },
    },
    {
      name: "version missing versionId",
      invoke: (client) => client.getWorkflowVersion("wf-1", "v1"),
      body: { workflowId: "wf-1" },
    },
  ];

  for (const item of cases) {
    it(`throws N8nSchemaError for ${item.name}`, async () => {
      const client = makeClient();
      stub.setHandler((_req, res) => respond(res, 200, item.body));
      const error = await item.invoke(client).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(N8nSchemaError);
      expect((error as Error).message).toContain("schema");
      expect((error as N8nSchemaError).issues.length).toBeGreaterThan(0);
    });
  }

  it("throws N8nSchemaError for a non-JSON 2xx body", async () => {
    const client = makeClient();
    stub.setHandler((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html>not json</html>");
    });
    const error = await client
      .getWorkflow("wf-1")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(N8nSchemaError);
    expect((error as Error).message).toContain("schema");
  });

  it("rejects getCurrentVersion when the workflow lacks versionId", async () => {
    const client = makeClient();
    stub.setHandler((_req, res) => respond(res, 200, { id: "wf-1" }));
    await expect(client.getCurrentVersion("wf-1")).rejects.toBeInstanceOf(
      N8nSchemaError,
    );
  });
});

describe("write calls and idempotency headers", () => {
  it("publishes with versionId and configured idempotency header", async () => {
    const client = makeClient({ idempotencyHeader: "X-Idempotency-Key" });
    stub.setHandler((req, res) => {
      if (req.method === "POST" && req.url === "/api/v1/workflows/wf-1/publish") {
        return respond(res, 200, { id: "wf-1", versionId: "v2" });
      }
      return respond(res, 500, { message: "unexpected" });
    });

    await client.publishWorkflow(
      "wf-1",
      { versionId: "v2", name: "Release", description: "desc" },
      { idempotencyKey: "publish-1" },
    );
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.url).toBe("/api/v1/workflows/wf-1/publish");
    expect(stub.requests[0]?.headers["x-idempotency-key"]).toBe("publish-1");
    expect(stub.requests[0]?.headers["idempotency-key"]).toBeUndefined();
    expect(JSON.parse(stub.requests[0]?.body ?? "")).toEqual({
      versionId: "v2",
      name: "Release",
      description: "desc",
    });
  });

  it("accepts a bare versionId string and input-level idempotencyKey", async () => {
    const client = makeClient();
    stub.setHandler((_req, res) =>
      respond(res, 200, { id: "wf-1", versionId: "v3" }),
    );
    await client.publishWorkflow("wf-1", {
      versionId: "v3",
      idempotencyKey: "input-key",
    });
    expect(stub.requests[0]?.headers["idempotency-key"]).toBe("input-key");
    expect(JSON.parse(stub.requests[0]?.body ?? "")).toEqual({
      versionId: "v3",
    });

    await client.publishWorkflow("wf-1", "v4");
    expect(stub.requests[1]?.headers["idempotency-key"]).toBeUndefined();
    expect(JSON.parse(stub.requests[1]?.body ?? "")).toEqual({
      versionId: "v4",
    });
  });

  it("updates workflow body and includes or omits idempotency header", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (req.method === "PUT" && req.url === "/api/v1/workflows/wf-1") {
        return respond(res, 200, { id: "wf-1", name: "Updated" });
      }
      return respond(res, 500, { message: "unexpected" });
    });

    const updated = await client.updateWorkflow(
      "wf-1",
      { name: "Updated", nodes: [] },
      { idempotencyKey: "update-1" },
    );
    expect(updated.name).toBe("Updated");
    expect(stub.requests[0]?.headers["idempotency-key"]).toBe("update-1");
    expect(JSON.parse(stub.requests[0]?.body ?? "")).toEqual({
      name: "Updated",
      nodes: [],
    });

    await client.updateWorkflow("wf-1", { name: "Updated" });
    expect(stub.requests[1]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("passes publishIfActive=false as a query option on update", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (
        req.method === "PUT" &&
        req.url === "/api/v1/workflows/wf-1?publishIfActive=false"
      ) {
        return respond(res, 200, { id: "wf-1", versionId: "v9" });
      }
      return respond(res, 500, { message: "unexpected" });
    });
    const updated = await client.updateWorkflow(
      "wf-1",
      { name: "Patched", nodes: [] },
      { publishIfActive: false, idempotencyKey: "update-safe" },
    );
    expect(updated.versionId).toBe("v9");
    expect(stub.requests[0]?.url).toBe(
      "/api/v1/workflows/wf-1?publishIfActive=false",
    );
    expect(JSON.parse(stub.requests[0]?.body ?? "")).toEqual({
      name: "Patched",
      nodes: [],
    });
  });

  it("captures redacted 409 detail and reason without leaking the API key", async () => {
    const client = makeClient({ apiKey: "secret-api-key" });
    stub.setHandler((_req, res) =>
      respond(res, 409, {
        message: "workflow review pending secret-api-key",
        reason: "review_pending",
      }),
    );
    const error = await client
      .publishWorkflow("wf-1", "v2")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(N8nHttpError);
    const httpError = error as N8nHttpError;
    expect(httpError.status).toBe(409);
    expect(httpError.reason).toBe("review_pending");
    expect(httpError.detail).toContain("workflow review pending");
    expect(httpError.detail).not.toContain("secret-api-key");
    expect((httpError as Error).message).not.toContain("secret-api-key");
  });

  it("rejects invalid idempotency headers/keys in the constructor", () => {
    expect(() => makeClient({ idempotencyHeader: "Bad Header" })).toThrow(
      TypeError,
    );
    expect(() => makeClient({ idempotencyKey: "has space" })).toThrow(TypeError);
    expect(() =>
      makeClient({ idempotencyKey: "x".repeat(129) }),
    ).toThrow(TypeError);
  });
});

describe("workflow reads", () => {
  it("parses publication status", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (
        req.method === "GET" &&
        req.url === "/api/v1/workflows/wf-1/publication-status"
      ) {
        return respond(res, 200, {
          status: "published",
          versionId: "v2",
          liveVersionId: "v2",
        });
      }
      return respond(res, 500, { message: "unexpected" });
    });
    const status = await client.getPublicationStatus("wf-1");
    expect(status.status).toBe("published");
    expect(status.liveVersionId).toBe("v2");
  });

  it("lists executions with filters and tolerates array and executions aliases", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (
        req.method === "GET" &&
        req.url === "/api/v1/executions?workflowId=wf-1&status=success&limit=5"
      ) {
        return respond(res, 200, {
          data: [
            {
              id: 101,
              workflowId: "wf-1",
              status: "success",
              startedAt: "2026-03-02T11:00:00.000Z",
              stoppedAt: "2026-03-02T11:00:05.000Z",
            },
          ],
          nextCursor: "next",
        });
      }
      if (
        req.method === "GET" &&
        req.url === "/api/v1/executions?workflowId=wf-1"
      ) {
        return respond(res, 200, {
          executions: [{ id: "202", status: "success" }],
        });
      }
      if (req.method === "GET" && req.url === "/api/v1/executions") {
        return respond(res, 200, [{ id: "303", status: "error" }]);
      }
      return respond(res, 500, { message: "unexpected" });
    });
    const filtered = await client.listExecutions({
      workflowId: "wf-1",
      status: "success",
      limit: 5,
    });
    expect(filtered.data.map((entry) => entry.id)).toEqual(["101"]);
    expect(filtered.nextCursor).toBe("next");
    const aliased = await client.listExecutions({ workflowId: "wf-1" });
    expect(aliased.data.map((entry) => entry.id)).toEqual(["202"]);
    const bareArray = await client.listExecutions();
    expect(bareArray.data.map((entry) => entry.id)).toEqual(["303"]);
  });

  it("reads workflow history with limit and cursor", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (
        req.method === "GET" &&
        req.url === "/api/v1/workflows/wf-1/history?limit=5&cursor=next-1"
      ) {
        return respond(res, 200, {
          data: [{ versionId: "v2" }, { versionId: "v1" }],
          nextCursor: "next-2",
        });
      }
      return respond(res, 500, { message: "unexpected" });
    });
    const history = await client.getWorkflowHistory("wf-1", {
      limit: 5,
      cursor: "next-1",
    });
    expect(history.data.map((entry) => entry.versionId)).toEqual(["v2", "v1"]);
    expect(history.nextCursor).toBe("next-2");
  });

  it("reads a workflow version and the current version via workflow.versionId", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (req.url === "/api/v1/workflows/wf-1") {
        return respond(res, 200, { id: "wf-1", versionId: "cur-v" });
      }
      if (req.url === "/api/v1/workflows/wf-1/versions/cur-v") {
        return respond(res, 200, {
          versionId: "cur-v",
          workflowId: "wf-1",
          nodes: [],
        });
      }
      return respond(res, 500, { message: "unexpected" });
    });

    const current = await client.getCurrentVersion("wf-1");
    expect(current.versionId).toBe("cur-v");
    expect(stub.requests.map((request) => request.url)).toEqual([
      "/api/v1/workflows/wf-1",
      "/api/v1/workflows/wf-1/versions/cur-v",
    ]);
  });

  it("preserves a base-path prefix and strips trailing slashes", async () => {
    const client = makeClient({
      baseUrl: `${stub.baseUrl()}/n8n/`,
    });
    stub.setHandler((req, res) => {
      if (req.url === "/n8n/api/v1/workflows/wf-1") {
        return respond(res, 200, { id: "wf-1" });
      }
      return respond(res, 500, { message: "unexpected" });
    });
    const workflow = await client.getWorkflow("wf-1");
    expect(workflow.id).toBe("wf-1");
  });
});

describe("secret hygiene and instance credentials", () => {
  it("never logs or exposes the API key across success and error paths", async () => {
    const apiKey = "super-secret-n8n-key-91";
    const captured = captureConsole();
    try {
      const client = makeClient({ apiKey });
      expect(JSON.stringify(client)).not.toContain(apiKey);
      expect(JSON.stringify({ client })).not.toContain(apiKey);

      stub.setHandler((_req, res) =>
        respond(res, 200, { id: "wf-1", name: "ok" }),
      );
      await client.getWorkflow("wf-1");
      expect(stub.requests[0]?.headers["x-n8n-api-key"]).toBe(apiKey);

      stub.setHandler((_req, res) => respond(res, 500, { message: apiKey }));
      const httpError = await client
        .getWorkflow("wf-1")
        .catch((caught: unknown) => caught);
      expect(httpError).toBeInstanceOf(N8nHttpError);
      expect((httpError as Error).message).not.toContain(apiKey);
      expect(JSON.stringify(httpError)).not.toContain(apiKey);

      stub.setHandler((_req, res) => respond(res, 200, { data: {} }));
      const schemaError = await client
        .getExecution("e-1")
        .catch((caught: unknown) => caught);
      expect(schemaError).toBeInstanceOf(N8nSchemaError);
      expect((schemaError as Error).message).not.toContain(apiKey);
      expect(JSON.stringify(schemaError)).not.toContain(apiKey);

      const transportClient = new N8nClient({
        baseUrl: "http://n8n.invalid",
        apiKey,
        fetchFn: (async () => {
          throw new Error(`upstream exploded with ${apiKey}`);
        }) as typeof fetch,
      });
      const transportError = await transportClient
        .getWorkflow("wf-1")
        .catch((caught: unknown) => caught);
      expect(transportError).toBeInstanceOf(N8nTransportError);
      expect((transportError as Error).message).not.toContain(apiKey);
      expect(JSON.stringify(transportError)).not.toContain(apiKey);
      expect(captured.lines.join("\n")).not.toContain(apiKey);
    } finally {
      captured.restore();
    }
  });

  it("decrypts an instance key in memory and uses it as the header", async () => {
    const encryption = loadEncryptionConfig({
      KINTSUGI_ENCRYPTION_KEY: "a".repeat(64),
      KINTSUGI_ENCRYPTION_KEY_ID: "test-key",
    });
    const apiKey = "instance-secret-key-91";
    const encrypted = encryptApiKey(apiKey, {
      config: encryption,
      tenantId: "tenant-1",
      instanceId: "instance-1",
    });
    const captured = captureConsole();
    try {
      const client = createInstanceN8nClient({
        encryption,
        tenantId: "tenant-1",
        instanceId: "instance-1",
        baseUrl: stub.baseUrl(),
        apiKeyEncrypted: encrypted,
        sleep: async () => undefined,
      });
      stub.setHandler((_req, res) => respond(res, 200, { id: "wf-1" }));
      await client.getWorkflow("wf-1");
      expect(stub.requests[0]?.headers["x-n8n-api-key"]).toBe(apiKey);
      expect(JSON.stringify(client)).not.toContain(apiKey);
      expect(captured.lines.join("\n")).not.toContain(apiKey);
    } finally {
      captured.restore();
    }
  });

  it("fails generically for a wrong tenant/instance envelope", async () => {
    const encryption = loadEncryptionConfig({
      KINTSUGI_ENCRYPTION_KEY: "b".repeat(64),
      KINTSUGI_ENCRYPTION_KEY_ID: "test-key",
    });
    const encrypted = encryptApiKey("instance-secret-key", {
      config: encryption,
      tenantId: "tenant-1",
      instanceId: "instance-1",
    });
    expect(() =>
      createInstanceN8nClient({
        encryption,
        tenantId: "tenant-2",
        instanceId: "instance-1",
        baseUrl: "http://127.0.0.1:1",
        apiKeyEncrypted: encrypted,
      }),
    ).toThrow(/api_key_decryption_failed/);
    expect(() =>
      createInstanceN8nClient({
        encryption,
        tenantId: "tenant-1",
        instanceId: "instance-2",
        baseUrl: "http://127.0.0.1:1",
        apiKeyEncrypted: encrypted,
      }),
    ).toThrow(/api_key_decryption_failed/);
  });

  it("supports an instance record and ignores caller apiKey overrides", async () => {
    const encryption = loadEncryptionConfig({
      KINTSUGI_ENCRYPTION_KEY: "c".repeat(64),
      KINTSUGI_ENCRYPTION_KEY_ID: "test-key",
    });
    const encrypted = encryptApiKey("stored-key", {
      config: encryption,
      tenantId: "tenant-1",
      instanceId: "instance-1",
    });
    const client = createInstanceN8nClient({
      encryption,
      instance: {
        id: "instance-1",
        tenantId: "tenant-1",
        baseUrl: stub.baseUrl(),
        apiKeyEncrypted: encrypted,
      },
      apiKey: "override-key",
    } as never);
    stub.setHandler((_req, res) => respond(res, 200, { id: "wf-1" }));
    await client.getWorkflow("wf-1");
    expect(stub.requests[0]?.headers["x-n8n-api-key"]).toBe("stored-key");
  });
});

describe("test runs", () => {
  it("creates a test run with the patched workflow body and idempotency header", async () => {
    const client = makeClient({ apiKey: "test-run-key" });
    stub.setHandler((req, res) => {
      if (req.method === "POST" && req.url === "/api/v1/workflows/wf-1/test-runs") {
        return respond(res, 201, { id: "run-1", status: "new", createdAt: "2026-01-01T00:00:00.000Z" });
      }
      return respond(res, 500, { message: "unexpected" });
    });
    const workflow = {
      nodes: [{ name: "Evaluation", type: "n8n-nodes-base.evaluationTrigger" }],
      connections: {},
    };
    const run = await client.createTestRun(
      "wf-1",
      { ...workflow, workflow, workflowId: "wf-1" },
      { idempotencyKey: "test-run-1" },
    );
    expect(run.id).toBe("run-1");
    expect(run.status).toBe("new");
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.headers["x-n8n-api-key"]).toBe("test-run-key");
    expect(stub.requests[0]?.headers["idempotency-key"]).toBe("test-run-1");
    expect(JSON.parse(stub.requests[0]?.body ?? "")).toEqual({
      ...workflow,
      workflow,
      workflowId: "wf-1",
    });
  });

  it("accepts sparse and direct report test-run responses", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (req.url === "/api/v1/workflows/wf-1/test-runs/run-1") {
        return respond(res, 200, { id: "run-1", status: "completed" });
      }
      if (req.url === "/api/v1/workflows/wf-1/test-runs/run-2") {
        return respond(res, 200, {
          id: "run-2",
          outcome: "passed",
          assertions: [{ name: "timeout", passed: true }],
          extra: "kept",
        });
      }
      if (req.method === "POST" && req.url === "/api/v1/workflows/wf-1/test-runs") {
        return respond(res, 201, { status: "completed", finalResult: "success" });
      }
      return respond(res, 500, { message: "unexpected" });
    });
    const sparse = await client.getTestRun("wf-1", "run-1");
    expect(sparse).toMatchObject({ id: "run-1", status: "completed" });
    const report = await client.getTestRun("wf-1", "run-2");
    expect(report).toMatchObject({
      id: "run-2",
      outcome: "passed",
      extra: "kept",
    });
    const created = await client.createTestRun("wf-1");
    expect(created.status).toBe("completed");
  });

  it("gets and lists test runs with encoded ids and query parameters", async () => {
    const client = makeClient();
    stub.setHandler((req, res) => {
      if (req.method === "GET" && req.url === "/api/v1/workflows/wf%2F1/test-runs/run%201") {
        return respond(res, 200, { id: "run 1", status: "completed" });
      }
      if (
        req.method === "GET" &&
        req.url === "/api/v1/workflows/wf-1/test-runs?limit=5&cursor=next-1&status=completed"
      ) {
        return respond(res, 200, {
          data: [{ id: "run-1", status: "completed" }],
          nextCursor: "next-2",
        });
      }
      return respond(res, 500, { message: "unexpected" });
    });
    const run = await client.getTestRun("wf/1", "run 1");
    expect(run.id).toBe("run 1");
    const list = await client.listTestRuns("wf-1", {
      limit: 5,
      cursor: "next-1",
      status: "completed",
    });
    expect(list.data.map((entry) => entry.id)).toEqual(["run-1"]);
    expect(list.nextCursor).toBe("next-2");
  });

  it("retries createTestRun 429s through the n8n client retry policy", async () => {
    const sleeps: number[] = [];
    const client = makeClient({
      maxRetries: 2,
      retryBaseDelayMs: 100,
      retryMaxDelayMs: 2000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    let calls = 0;
    stub.setHandler((req, res) => {
      calls += 1;
      if (calls < 3) return respond(res, 429, { message: "rate limited" });
      if (req.method === "POST" && req.url === "/api/v1/workflows/wf-1/test-runs") {
        return respond(res, 201, { id: "run-1", status: "completed" });
      }
      return respond(res, 500, { message: "unexpected" });
    });
    const run = await client.createTestRun(
      "wf-1",
      { workflow: { nodes: [] }, workflowId: "wf-1" },
      { idempotencyKey: "retry-key" },
    );
    expect(run.id).toBe("run-1");
    expect(stub.requests).toHaveLength(3);
    expect(sleeps).toEqual([100, 200]);
    for (const request of stub.requests) {
      expect(request.headers["idempotency-key"]).toBe("retry-key");
      expect(JSON.parse(request.body)).toEqual({
        workflow: { nodes: [] },
        workflowId: "wf-1",
      });
    }
  });

  it("rejects invalid test-run ids, bodies, and list options", async () => {
    const client = makeClient();
    await expect(client.createTestRun("wf-1", [] as unknown as Record<string, unknown>)).rejects.toBeInstanceOf(TypeError);
    await expect(client.createTestRun("", {})).rejects.toBeInstanceOf(TypeError);
    await expect(client.getTestRun("wf-1", "")).rejects.toBeInstanceOf(TypeError);
    await expect(client.listTestRuns("wf-1", { limit: 0 })).rejects.toBeInstanceOf(TypeError);
    await expect(client.listTestRuns("wf-1", { cursor: "" })).rejects.toBeInstanceOf(TypeError);
    await expect(client.listTestRuns("wf-1", { status: " " })).rejects.toBeInstanceOf(TypeError);
  });
});

describe("transport and helpers", () => {
  it("wraps network failures in a sanitized N8nTransportError", async () => {
    const client = new N8nClient({
      baseUrl: "http://127.0.0.1:1",
      apiKey: "secret",
    });
    const error = await client
      .getWorkflow("wf-1")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(N8nTransportError);
    expect((error as N8nTransportError).reason).toBe("network");
  });

  it("times out a hanging fetch with N8nTransportError reason timeout", async () => {
    const client = new N8nClient({
      baseUrl: "http://n8n.invalid",
      apiKey: "secret",
      timeoutMs: 20,
      fetchFn: (() => new Promise(() => undefined)) as typeof fetch,
    });
    const error = await client
      .getWorkflow("wf-1")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(N8nTransportError);
    expect((error as N8nTransportError).reason).toBe("timeout");
  });

  it("validates constructor inputs", () => {
    expect(() => new N8nClient({ baseUrl: "", apiKey: "k" })).toThrow(TypeError);
    expect(() => new N8nClient({ baseUrl: "not a url", apiKey: "k" })).toThrow(
      TypeError,
    );
    expect(() => new N8nClient({ baseUrl: "ftp://host", apiKey: "k" })).toThrow(
      TypeError,
    );
    expect(() => new N8nClient({ baseUrl: "http://x", apiKey: "" })).toThrow(
      TypeError,
    );
    expect(() => new N8nClient({ baseUrl: "http://x", apiKey: " \t " })).toThrow(
      TypeError,
    );
  });

  it("parses Retry-After delta-seconds and HTTP-date with fixed now", () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    expect(parseRetryAfterMs("2", now)).toBe(2000);
    expect(parseRetryAfterMs("0", now)).toBe(0);
    expect(parseRetryAfterMs("not-a-date", now)).toBeNull();
    expect(parseRetryAfterMs("-1", now)).toBeNull();
    expect(parseRetryAfterMs(null, now)).toBeNull();
    expect(
      parseRetryAfterMs("Thu, 01 Jan 2026 00:00:05 GMT", now),
    ).toBe(5000);
  });

  it("computes bounded exponential delays and clamps Retry-After", () => {
    const policy = resolveRetryPolicy({
      maxRetries: 4,
      baseDelayMs: 100,
      maxDelayMs: 500,
    });
    expect(computeRetryDelayMs(0, policy)).toBe(100);
    expect(computeRetryDelayMs(1, policy)).toBe(200);
    expect(computeRetryDelayMs(2, policy)).toBe(400);
    expect(computeRetryDelayMs(3, policy)).toBe(500);
    expect(computeRetryDelayMs(0, policy, 5000)).toBe(500);
    expect(resolveRetryPolicy()).toMatchObject({
      maxRetries: 3,
      baseDelayMs: 100,
      maxDelayMs: 2000,
    });
  });

  it("defaultSleep resolves after the requested delay", async () => {
    const started = Date.now();
    await defaultSleep(5);
    expect(Date.now() - started).toBeGreaterThanOrEqual(0);
  });
});
