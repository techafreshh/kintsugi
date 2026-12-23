import http from "node:http";
import { describe, expect, it } from "vitest";
import {
  buildCapturedPayloadCode,
  rewriteHttpUrl,
  stripWorkflowCredentials,
  transformWorkflow,
  KINTSUGI_PAYLOAD_NODE,
  KINTSUGI_TRIGGER_NODE,
} from "../runner/src/workflow-transform.js";
import {
  buildCassetteKey,
  createRunnerMockProxy,
  hashBody,
  startMockProxyServer,
  UNMATCHED_RESPONSE_BODY,
} from "../runner/src/mock-proxy.js";
import { createLocalBackend } from "../runner/src/local-backend.js";
import { executeLocalNode } from "../runner/src/local-nodes.js";
import { normalizeRunnerJob } from "../runner/src/job.js";
import { loadRunnerConfig, resolveJobLimits } from "../runner/src/config.js";

function config(overrides: Record<string, unknown> = {}) {
  return {
    ...loadRunnerConfig({}),
    backend: "local" as const,
    timeoutMs: 5000,
    ...overrides,
  };
}

function httpRequest(
  url: string,
  options: { method?: string; body?: string } = {},
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      url,
      {
        method: options.method ?? "GET",
        headers:
          options.body !== undefined
            ? {
                "content-type": "application/json",
                "content-length": String(Buffer.byteLength(options.body)),
              }
            : {},
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        response.on("error", reject);
      },
    );
    request.on("error", reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

describe("workflow transformation", () => {
  it("strips real credentials, neutralizes authentication, and injects the payload path", () => {
    const secretValue = ["SUPER", "SECRET", "TOKEN"].join("-");
    const workflow = {
      id: "wf-demo",
      name: "Demo",
      nodes: [
        {
          name: "Webhook",
          type: "n8n-nodes-base.webhook",
          parameters: { path: "demo" },
        },
        {
          name: "HTTP",
          type: "n8n-nodes-base.httpRequest",
          credentials: {
            httpHeaderAuth: { id: "real-id", name: "real-name", token: secretValue },
          },
          parameters: {
            url: "https://api.example.test/v1/items",
            method: "GET",
            authentication: "genericCredentialType",
            genericAuthType: "httpHeaderAuth",
          },
        },
        {
          name: "Set",
          type: "n8n-nodes-base.set",
          parameters: { value: "={{ $json.id }}" },
        },
      ],
      connections: {
        Webhook: { main: [[{ node: "HTTP", type: "main", index: 0 }]] },
        HTTP: { main: [[{ node: "Set", type: "main", index: 0 }]] },
      },
    };
    const transformed = transformWorkflow(workflow, {
      payload: { id: 99, email: "a@example.test" },
      proxyBase: "http://127.0.0.1:18080",
    });
    const text = JSON.stringify(transformed.workflow);
    expect(text).not.toContain(secretValue);
    expect(text).not.toContain("real-id");
    expect(text).not.toContain("kintsugi-dummy-credential");
    expect(text).not.toContain("httpHeaderAuth");
    expect(transformed.workflowId).toBe("wf-demo");
    expect(transformed.originalNodeNames).toEqual(["HTTP", "Set"]);
    expect(transformed.httpNodeNames).toEqual(["HTTP"]);
    const nodes = transformed.workflow.nodes as Array<Record<string, unknown>>;
    expect(nodes.map((node) => node.name)).toEqual([
      KINTSUGI_TRIGGER_NODE,
      KINTSUGI_PAYLOAD_NODE,
      "HTTP",
      "Set",
    ]);
    const payloadNode = nodes.find((node) => node.name === KINTSUGI_PAYLOAD_NODE);
    expect(String((payloadNode?.parameters as Record<string, unknown>).jsCode)).toContain("99");
    const httpNode = nodes.find((node) => node.name === "HTTP");
    expect(httpNode).not.toHaveProperty("credentials");
    const httpParameters = httpNode?.parameters as Record<string, unknown>;
    expect(httpParameters.authentication).toBe("none");
    expect(httpParameters).not.toHaveProperty("genericAuthType");
    const url = String(httpParameters.url ?? "");
    expect(url).toBe(
      `={{ 'http://127.0.0.1:18080/__proxy?url=${encodeURIComponent(
        "https://api.example.test/v1/items",
      )}' + '&node=HTTP&item=' + ($itemIndex || 0) }}`,
    );
    const encodedTarget = /__proxy\?url=([^']*)/.exec(url)?.[1] ?? "";
    expect(decodeURIComponent(encodedTarget)).toBe("https://api.example.test/v1/items");
    const connections = transformed.workflow.connections as Record<string, unknown>;
    expect(connections[KINTSUGI_TRIGGER_NODE]).toBeTruthy();
    expect(connections[KINTSUGI_PAYLOAD_NODE]).toBeTruthy();
    expect(connections.Webhook).toBeUndefined();
    const stripped = stripWorkflowCredentials(workflow);
    for (const node of stripped.nodes as Array<Record<string, unknown>>) {
      expect(node).not.toHaveProperty("credentials");
    }
    expect(buildCapturedPayloadCode({ a: 1 })).toContain("return [{ json:");
  });

  it("neutralizes authentication parameters even after server redaction removed credentials", () => {
    const redactedWorkflow = {
      nodes: [
        {
          name: "HTTP",
          type: "n8n-nodes-base.httpRequest",
          parameters: {
            url: "https://api.example.test/items",
            authentication: "predefinedCredentialType",
            nodeCredentialType: "httpBasicAuth",
          },
        },
      ],
      connections: {},
    };
    const transformed = transformWorkflow(redactedWorkflow, {
      proxyBase: "http://127.0.0.1:18080",
    });
    const node = (transformed.workflow.nodes as Array<Record<string, unknown>>).find(
      (entry) => entry.name === "HTTP",
    );
    expect(node).not.toHaveProperty("credentials");
    const parameters = node?.parameters as Record<string, unknown>;
    expect(parameters.authentication).toBe("none");
    expect(parameters).not.toHaveProperty("nodeCredentialType");
  });

  it("rewrites request URLs without altering JSON bodies or payload parameters", () => {
    const jsonBody = {
      callback: {
        url: "https://callback.example.test/done",
        endpoint: "https://payload.example.test/endpoint",
      },
      uri: "https://body.example.test/uri",
    };
    const bodyParameters = {
      parameters: [{ name: "url", value: "https://payload-body.example.test" }],
    };
    const headerParameters = {
      parameters: [{ name: "url", value: "https://header.example.test" }],
    };
    const transformed = transformWorkflow(
      {
        nodes: [
          {
            name: "HTTP",
            type: "n8n-nodes-base.httpRequest",
            parameters: {
              url: "https://api.example.test/hook",
              method: "POST",
              jsonBody,
              bodyParameters,
              headerParameters,
            },
          },
        ],
        connections: {},
      },
      { proxyBase: "http://127.0.0.1:18080" },
    );
    const node = (transformed.workflow.nodes as Array<Record<string, unknown>>).find(
      (entry) => entry.name === "HTTP",
    );
    const parameters = node?.parameters as Record<string, unknown>;
    expect(String(parameters.url)).toContain("http://127.0.0.1:18080/__proxy?url=");
    expect(parameters.jsonBody).toEqual(jsonBody);
    expect(parameters.bodyParameters).toEqual(bodyParameters);
    expect(parameters.headerParameters).toEqual(headerParameters);
  });

  it("rewrites static and expression HTTP URLs to the loopback proxy", () => {
    expect(
      rewriteHttpUrl("https://api.example.test/v1?a=1", "http://127.0.0.1:18080"),
    ).toBe(
      "http://127.0.0.1:18080/__proxy?url=https%3A%2F%2Fapi.example.test%2Fv1%3Fa%3D1",
    );
    expect(
      rewriteHttpUrl("={{ $json.url }}", "http://127.0.0.1:18080"),
    ).toContain("encodeURIComponent($json.url)");
    expect(
      rewriteHttpUrl("=https://static.example.test/x", "http://127.0.0.1:18080"),
    ).toContain("__proxy?url=");
  });
});

describe("runner cassette mock proxy", () => {
  const cassette = [
    {
      request: { method: "POST", url: "https://api.example.test/orders", body: '{"id":1}' },
      response: { status: 201, headers: { "x-test": "yes" }, body: { created: true } },
    },
  ];

  it("matches by method, URL, and SHA-256 body hash and records 599 violations", () => {
    const proxy = createRunnerMockProxy(cassette);
    const hit = proxy.handle({
      method: "POST",
      url: "https://api.example.test/orders",
      body: '{"id":1}',
    });
    expect(hit.status).toBe(201);
    expect(hit.body).toEqual({ created: true });
    expect(proxy.stats()).toMatchObject({ mockedCalls: 1, violations: 0, totalCalls: 1 });
    const miss = proxy.handle({
      method: "POST",
      url: "https://api.example.test/orders",
      body: '{"id":2}',
    });
    expect(miss.status).toBe(599);
    expect(miss.body).toBe(UNMATCHED_RESPONSE_BODY);
    expect(proxy.violations).toBe(1);
    expect(proxy.violationRecords).toEqual([
      expect.objectContaining({
        reason: "unmatched_request",
        url: "https://api.example.test/orders",
        status: 599,
      }),
    ]);
    expect(proxy.report()).toMatchObject({ mockedCalls: 1, violations: 1 });
    expect(
      buildCassetteKey("POST", "https://api.example.test/orders", '{"id":1}'),
    ).toBe(
      `POST:https://api.example.test/orders:${hashBody('{"id":1}')}`,
    );
  });

  it("serves loopback HTTP proxy requests and exposes health/report endpoints", async () => {
    const server = await startMockProxyServer({ cassette });
    try {
      const health = await httpRequest(`${server.url}/__health`);
      expect(health.status).toBe(200);
      expect(JSON.parse(health.text)).toEqual({ ok: true });
      const proxied = await httpRequest(
        `${server.url}/__proxy?url=${encodeURIComponent("https://api.example.test/orders")}`,
        { method: "POST", body: '{"id":1}' },
      );
      expect(proxied.status).toBe(201);
      expect(JSON.parse(proxied.text)).toEqual({ created: true });
      const report = await httpRequest(`${server.url}/__report`);
      const reportBody = JSON.parse(report.text) as Record<string, unknown>;
      expect(reportBody.mockedCalls).toBe(1);
      expect(reportBody.violations).toBe(0);
      const miss = await httpRequest(
        `${server.url}/__proxy?url=${encodeURIComponent("https://api.example.test/nope")}`,
      );
      expect(miss.status).toBe(599);
      const missReport = JSON.parse((await httpRequest(`${server.url}/__report`)).text) as Record<string, unknown>;
      expect(missReport.violations).toBe(1);
    } finally {
      await server.close();
    }
  });
});

describe("local runner backend execution", () => {
  it("executes trigger payload, HTTP cassette, Set, Code, and IF nodes with node results", async () => {
    const job = normalizeRunnerJob({
      jobId: "local-1",
      workflow: {
        nodes: [
          { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
          {
            name: "HTTP",
            type: "n8n-nodes-base.httpRequest",
            parameters: { url: "https://api.example.test/orders", method: "POST", body: '{"id":7}' },
          },
          {
            name: "Map",
            type: "n8n-nodes-base.set",
            parameters: { total: "={{ $json.amount * 2 }}" },
          },
          {
            name: "Check",
            type: "n8n-nodes-base.if",
            parameters: {
              conditions: {
                number: [
                  { value1: "={{ $json.total }}", operation: "larger", value2: 50 },
                ],
              },
            },
          },
          {
            name: "Code",
            type: "n8n-nodes-base.code",
            parameters: { jsCode: "return [{ json: { final: $json.total + 1 } }];" },
          },
        ],
        connections: {
          Start: { main: [[{ node: "HTTP", type: "main", index: 0 }]] },
          HTTP: { main: [[{ node: "Map", type: "main", index: 0 }]] },
          Map: { main: [[{ node: "Check", type: "main", index: 0 }]] },
          Check: {
            main: [
              [{ node: "Code", type: "main", index: 0 }],
              [],
            ],
          },
        },
      },
      payload: { orderId: 7 },
      cassette: [
        {
          request: { method: "POST", url: "https://api.example.test/orders", body: '{"id":7}' },
          response: { status: 200, body: { amount: 30 } },
        },
      ],
    });
    const backend = createLocalBackend({ config: config() });
    const result = await backend.execute(job, {
      limits: resolveJobLimits(config(), job.limits),
    });
    expect(result.error ?? null).toBeNull();
    expect(result.workflowFailed).toBe(false);
    expect(result.mockedCalls).toBe(1);
    expect(result.violations).toBe(0);
    const names = result.nodeResults.map((node) => (node as { name: string }).name);
    expect(names).toEqual(
      expect.arrayContaining(["Kintsugi Trigger", "Kintsugi Payload", "HTTP", "Map", "Check", "Code"]),
    );
    const codeNode = result.nodeResults.find(
      (node) => (node as { name: string }).name === "Code",
    ) as Record<string, unknown>;
    expect(codeNode.status).toBe("success");
    expect(JSON.stringify(codeNode.output)).toContain("61");
    expect(result.cleanup).toMatchObject({ containersRemoved: 0, complete: true });
  });

  it("returns violations and performs zero live egress for unmatched URLs", async () => {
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
    try {
      const job = normalizeRunnerJob({
        workflow: {
          nodes: [
            {
              name: "HTTP",
              type: "n8n-nodes-base.httpRequest",
              parameters: { url: "https://external.example.test/live", method: "GET" },
            },
          ],
          connections: {},
        },
        cassette: [],
      });
      const backend = createLocalBackend({ config: config() });
      const result = await backend.execute(job, {
        limits: resolveJobLimits(config(), job.limits),
      });
      expect(result.violations).toBe(1);
      expect(result.workflowFailed).toBe(true);
      expect(fetchCalls).toBe(0);
      expect(result.violationRecords?.[0]).toMatchObject({
        url: "https://external.example.test/live",
        status: 599,
      });
    } finally {
      Object.defineProperty(globalThis, "fetch", {
        configurable: true,
        writable: true,
        value: originalFetch,
      });
    }
  });

  it("retries a configured HTTP node after a recorded 429 until it succeeds", async () => {
    const url = "https://api.example.test/rate-limited";
    const job = normalizeRunnerJob({
      workflow: {
        nodes: [
          { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
          {
            name: "Retry HTTP",
            type: "n8n-nodes-base.httpRequest",
            retryOnFail: true,
            maxTries: 3,
            parameters: { url, method: "GET" },
          },
        ],
        connections: {
          Start: { main: [[{ node: "Retry HTTP", type: "main", index: 0 }]] },
        },
      },
      payload: { id: 1 },
      cassette: [
        {
          request: { method: "GET", url },
          response: {
            status: 429,
            headers: { "content-type": "application/json" },
            body: { error: "rate_limited" },
          },
        },
      ],
    });
    const backend = createLocalBackend({ config: config() });
    const result = await backend.execute(job, {
      limits: resolveJobLimits(config(), job.limits),
    });
    expect(result.error ?? null).toBeNull();
    expect(result.workflowFailed).toBe(false);
    expect(result.mockedCalls).toBe(2);
    expect(result.violations).toBe(0);
    const httpNode = result.nodeResults.find(
      (node) => (node as { name: string }).name === "Retry HTTP",
    ) as Record<string, unknown>;
    expect(httpNode.status).toBe("success");
    expect(httpNode.attempts).toBe(2);
    expect(JSON.stringify(httpNode.output)).toContain("retried");
  });

  it("isolates retry recovery attempts between distinct nodes issuing the same request", async () => {
    const url = "https://api.example.test/shared-nodes";
    const job = normalizeRunnerJob({
      workflow: {
        nodes: [
          { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
          {
            name: "First HTTP",
            type: "n8n-nodes-base.httpRequest",
            retryOnFail: true,
            maxTries: 2,
            parameters: { url, method: "GET" },
          },
          {
            name: "Second HTTP",
            type: "n8n-nodes-base.httpRequest",
            retryOnFail: true,
            maxTries: 2,
            parameters: { url, method: "GET" },
          },
        ],
        connections: {
          Start: { main: [[{ node: "First HTTP", type: "main", index: 0 }]] },
          "First HTTP": { main: [[{ node: "Second HTTP", type: "main", index: 0 }]] },
        },
      },
      cassette: [
        {
          request: { method: "GET", url },
          response: {
            status: 429,
            headers: { "content-type": "application/json" },
            body: { error: "rate_limited" },
          },
        },
      ],
    });
    const backend = createLocalBackend({ config: config() });
    const result = await backend.execute(job, {
      limits: resolveJobLimits(config(), job.limits),
    });
    expect(result.error ?? null).toBeNull();
    expect(result.workflowFailed).toBe(false);
    expect(result.mockedCalls).toBe(4);
    expect(
      (result.calls ?? []).map((call) => (call as { status: number }).status),
    ).toEqual([429, 200, 429, 200]);
    for (const name of ["First HTTP", "Second HTTP"]) {
      const node = result.nodeResults.find(
        (entry) => (entry as { name: string }).name === name,
      ) as Record<string, unknown>;
      expect(node.status).toBe("success");
      expect(node.attempts).toBe(2);
    }
  });

  it("does not leak retry recovery from a retrying node to another node", async () => {
    const url = "https://api.example.test/shared-boundary";
    const job = normalizeRunnerJob({
      workflow: {
        nodes: [
          { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
          {
            name: "Retry HTTP",
            type: "n8n-nodes-base.httpRequest",
            retryOnFail: true,
            maxTries: 2,
            parameters: { url, method: "GET" },
          },
          {
            name: "Plain HTTP",
            type: "n8n-nodes-base.httpRequest",
            parameters: { url, method: "GET" },
          },
        ],
        connections: {
          Start: { main: [[{ node: "Retry HTTP", type: "main", index: 0 }]] },
          "Retry HTTP": { main: [[{ node: "Plain HTTP", type: "main", index: 0 }]] },
        },
      },
      cassette: [
        {
          request: { method: "GET", url },
          response: {
            status: 429,
            headers: { "content-type": "application/json" },
            body: { error: "rate_limited" },
          },
        },
      ],
    });
    const backend = createLocalBackend({ config: config() });
    const result = await backend.execute(job, {
      limits: resolveJobLimits(config(), job.limits),
    });
    expect(result.workflowFailed).toBe(true);
    expect(result.mockedCalls).toBe(3);
    expect(
      (result.calls ?? []).map((call) => (call as { status: number }).status),
    ).toEqual([429, 200, 429]);
    const retryNode = result.nodeResults.find(
      (entry) => (entry as { name: string }).name === "Retry HTTP",
    ) as Record<string, unknown>;
    expect(retryNode.status).toBe("success");
    expect(retryNode.attempts).toBe(2);
    const plainNode = result.nodeResults.find(
      (entry) => (entry as { name: string }).name === "Plain HTTP",
    ) as Record<string, unknown>;
    expect(plainNode.status).toBe("error");
    expect(plainNode.attempts).toBeUndefined();
    expect(plainNode.error).toBe("Request failed with status code 429");
  });

  it("scopes retry recovery per item in a multi-item HTTP batch", async () => {
    const url = "https://api.example.test/shared-batch";
    const job = normalizeRunnerJob({
      workflow: {
        nodes: [
          { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
          {
            name: "Seed",
            type: "n8n-nodes-base.code",
            parameters: {
              jsCode: "return [{ json: { idx: 1 } }, { json: { idx: 2 } }];",
            },
          },
          {
            name: "Batch HTTP",
            type: "n8n-nodes-base.httpRequest",
            retryOnFail: true,
            maxTries: 3,
            parameters: { url, method: "GET" },
          },
        ],
        connections: {
          Start: { main: [[{ node: "Seed", type: "main", index: 0 }]] },
          Seed: { main: [[{ node: "Batch HTTP", type: "main", index: 0 }]] },
        },
      },
      cassette: [
        {
          request: { method: "GET", url },
          response: {
            status: 429,
            headers: { "content-type": "application/json" },
            body: { error: "rate_limited" },
          },
        },
      ],
    });
    const backend = createLocalBackend({ config: config() });
    const result = await backend.execute(job, {
      limits: resolveJobLimits(config(), job.limits),
    });
    expect(result.error ?? null).toBeNull();
    expect(result.workflowFailed).toBe(false);
    expect(result.mockedCalls).toBe(5);
    expect(
      (result.calls ?? []).map((call) => (call as { status: number }).status),
    ).toEqual([429, 200, 429, 200, 200]);
    const batchNode = result.nodeResults.find(
      (entry) => (entry as { name: string }).name === "Batch HTTP",
    ) as Record<string, unknown>;
    expect(batchNode.status).toBe("success");
    expect(batchNode.attempts).toBe(3);
    expect((batchNode.output as unknown[]).length).toBe(2);
  });

  it("fails a recorded 429 when the node does not enable retries", async () => {
    const url = "https://api.example.test/rate-limited";
    const job = normalizeRunnerJob({
      workflow: {
        nodes: [
          { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
          {
            name: "HTTP",
            type: "n8n-nodes-base.httpRequest",
            parameters: { url, method: "GET" },
          },
        ],
        connections: {
          Start: { main: [[{ node: "HTTP", type: "main", index: 0 }]] },
        },
      },
      cassette: [
        {
          request: { method: "GET", url },
          response: {
            status: 429,
            headers: { "content-type": "application/json" },
            body: { error: "rate_limited" },
          },
        },
      ],
    });
    const backend = createLocalBackend({ config: config() });
    const result = await backend.execute(job, {
      limits: resolveJobLimits(config(), job.limits),
    });
    expect(result.workflowFailed).toBe(true);
    expect(result.mockedCalls).toBe(1);
    expect(result.violations).toBe(0);
    const httpNode = result.nodeResults.find(
      (node) => (node as { name: string }).name === "HTTP",
    ) as Record<string, unknown>;
    expect(httpNode.status).toBe("error");
    expect(httpNode.error).toBe("Request failed with status code 429");
    expect(httpNode.attempts).toBeUndefined();
  });

  it("treats maxTries as total attempts and fails when capped at one", async () => {
    const url = "https://api.example.test/rate-limited";
    const job = normalizeRunnerJob({
      workflow: {
        nodes: [
          { name: "Start", type: "n8n-nodes-base.manualTrigger", parameters: {} },
          {
            name: "HTTP",
            type: "n8n-nodes-base.httpRequest",
            retryOnFail: true,
            maxTries: 1,
            retries: 3,
            parameters: { url, method: "GET" },
          },
        ],
        connections: {
          Start: { main: [[{ node: "HTTP", type: "main", index: 0 }]] },
        },
      },
      cassette: [
        {
          request: { method: "GET", url },
          response: {
            status: 429,
            headers: { "content-type": "application/json" },
            body: { error: "rate_limited" },
          },
        },
      ],
    });
    const backend = createLocalBackend({ config: config() });
    const result = await backend.execute(job, {
      limits: resolveJobLimits(config(), job.limits),
    });
    expect(result.workflowFailed).toBe(true);
    expect(result.mockedCalls).toBe(1);
    expect(result.violations).toBe(0);
    const httpNode = result.nodeResults.find(
      (node) => (node as { name: string }).name === "HTTP",
    ) as Record<string, unknown>;
    expect(httpNode.status).toBe("error");
    expect(httpNode.attempts).toBe(1);
  });

  it("keeps resolved HTTP header and body values literal without double evaluation", async () => {
    const seen: Array<{
      url: string;
      body: string;
      headers: http.IncomingHttpHeaders;
    }> = [];
    const server = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        seen.push({
          url: request.url ?? "",
          body: Buffer.concat(chunks).toString("utf8"),
          headers: request.headers,
        });
        response.writeHead(200, { "content-type": "application/json" });
        response.end('{"ok":true}');
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    try {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      const literal = "{{ 1 + 1 }}";
      const outcome = await executeLocalNode(
        {
          name: "HTTP",
          type: "n8n-nodes-base.httpRequest",
          parameters: {
            url: "https://api.example.test/echo",
            method: "POST",
            sendBody: true,
            jsonBody: "={{ $json.text }}",
            headerParameters: {
              parameters: [{ name: "x-echo", value: "={{ $json.text }}" }],
            },
          },
        },
        [{ json: { text: literal } }],
        {
          payload: { text: literal },
          proxy: { host: "127.0.0.1", port },
          deadlineAt: Date.now() + 2000,
          nodeState: new Map(),
        },
      );
      expect(outcome.status).toBe("success");
      expect(outcome.error).toBeUndefined();
      expect(seen).toHaveLength(1);
      const proxied = new URL(seen[0]?.url ?? "", "http://127.0.0.1");
      expect(proxied.pathname).toBe("/__proxy");
      expect(proxied.searchParams.get("url")).toBe("https://api.example.test/echo");
      expect(seen[0]?.body).toBe(literal);
      expect(seen[0]?.headers["x-echo"]).toBe(literal);
    } finally {
      await new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    }
  });

  it("enforces job limits as a lower-only cap and stops timed-out code", async () => {
    const base = config({ timeoutMs: 30, cpuLimit: 2, memoryMb: 512, pidsLimit: 64 });
    const lowered = resolveJobLimits(base, {
      limits: { timeoutMs: 10, cpuLimit: 4, memoryMb: 128, pidsLimit: 1024 },
    });
    expect(lowered).toMatchObject({
      timeoutMs: 10,
      cpuLimit: 2,
      memoryMb: 128,
      pidsLimit: 64,
    });
    const job = normalizeRunnerJob({
      workflow: {
        nodes: [
          {
            name: "Spin",
            type: "n8n-nodes-base.code",
            parameters: { jsCode: "while (true) {}" },
          },
        ],
        connections: {},
      },
      limits: { timeoutMs: 20 },
    });
    const backend = createLocalBackend({ config: base });
    const started = Date.now();
    const result = await backend.execute(job, { limits: lowered });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(2000);
    expect(result.timedOut === true || result.workflowFailed === true).toBe(true);
  });
});
