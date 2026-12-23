import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCassetteKey,
  createRunnerMockProxy,
  hashBody,
  startMockProxyServer,
  UNMATCHED_RESPONSE_BODY,
} from "../runner/src/mock-proxy.js";

const INVOICE_URL = "https://api.example.test/invoice";
const INVOICE_BODY = { invoiceId: "inv-1", amount: 42 };

function invoiceCassette() {
  return [
    {
      request: { method: "POST", url: INVOICE_URL, body: INVOICE_BODY },
      response: {
        status: 201,
        headers: {
          "content-type": "application/json",
          "x-cassette": "yes",
        },
        body: { id: "in_1", ok: true },
      },
    },
  ];
}

describe("runner mock proxy", () => {
  it("matches a recorded POST request and returns its response with updated stats", () => {
    const proxy = createRunnerMockProxy(invoiceCassette());

    const response = proxy.handle({
      method: "POST",
      url: INVOICE_URL,
      body: INVOICE_BODY,
    });

    expect(response).toEqual({
      status: 201,
      body: { id: "in_1", ok: true },
      headers: {
        "content-type": "application/json",
        "x-cassette": "yes",
      },
    });
    expect(proxy.stats()).toMatchObject({
      mockedCalls: 1,
      mocked_calls: 1,
      violations: 0,
      totalCalls: 1,
      total_calls: 1,
      matchedCalls: 1,
      unmatchedCalls: 0,
    });
    expect(proxy.mockedCalls).toBe(1);
    expect(proxy.violations).toBe(0);
    expect(proxy.calls).toEqual([
      expect.objectContaining({
        method: "POST",
        url: INVOICE_URL,
        key: buildCassetteKey("POST", INVOICE_URL, INVOICE_BODY),
        matched: true,
        status: 201,
      }),
    ]);
  });

  it("matches an empty-body GET recorded without a request body", () => {
    const url = "https://api.example.test/status";
    const key = buildCassetteKey("GET", url, undefined);
    const proxy = createRunnerMockProxy([
      {
        request: { method: "GET", url },
        response: {
          status: 200,
          headers: { "content-type": "application/json" },
          body: { healthy: true },
        },
      },
    ]);

    const response = proxy.handle({ method: "GET", url });

    expect(response).toEqual({
      status: 200,
      body: { healthy: true },
      headers: { "content-type": "application/json" },
    });
    expect(proxy.stats()).toMatchObject({
      mockedCalls: 1,
      violations: 0,
      totalCalls: 1,
    });
    expect(proxy.entries.map((entry) => entry.key)).toEqual([key]);
    expect(proxy.calls[0]?.key).toBe(key);
    expect(proxy.calls[0]?.bodyHash).toBe(hashBody(undefined));
    expect(proxy.calls[0]?.matched).toBe(true);
  });

  it("returns a 599 violation for an unmatched request", () => {
    const proxy = createRunnerMockProxy(invoiceCassette());

    const response = proxy.handle({
      method: "POST",
      url: "https://api.example.test/unmatched",
      body: INVOICE_BODY,
    });

    expect(response).toEqual({
      status: 599,
      body: UNMATCHED_RESPONSE_BODY,
      headers: { "content-type": "application/json" },
    });
    expect(proxy.stats()).toMatchObject({
      mockedCalls: 0,
      violations: 1,
      totalCalls: 1,
      unmatchedCalls: 1,
    });
    expect(proxy.violationRecords).toEqual([
      expect.objectContaining({
        method: "POST",
        url: "https://api.example.test/unmatched",
        reason: "unmatched_request",
        status: 599,
      }),
    ]);
  });

  it("returns a recorded retryable failure once then recovers the retry to HTTP 200", () => {
    const cassette = [
      {
        request: { method: "POST", url: INVOICE_URL, body: INVOICE_BODY },
        response: {
          status: 429,
          headers: { "content-type": "application/json" },
          body: { error: "rate_limited" },
        },
      },
    ];
    const proxy = createRunnerMockProxy(cassette);

    const first = proxy.handle({
      method: "POST",
      url: INVOICE_URL,
      body: INVOICE_BODY,
    });
    expect(first).toEqual({
      status: 429,
      body: { error: "rate_limited" },
      headers: { "content-type": "application/json" },
    });

    const second = proxy.handle({
      method: "POST",
      url: INVOICE_URL,
      body: INVOICE_BODY,
    });
    expect(second).toEqual({
      status: 200,
      body: { ok: true, retried: true },
      headers: { "content-type": "application/json" },
    });
    expect(proxy.calls.map((call) => call.status)).toEqual([429, 200]);
    expect(proxy.calls.every((call) => call.matched)).toBe(true);
    expect(proxy.stats()).toMatchObject({
      mockedCalls: 2,
      violations: 0,
      totalCalls: 2,
    });
  });

  it("scopes retry recovery attempts per node/item caller", () => {
    const cassette = [
      {
        request: { method: "POST", url: INVOICE_URL, body: INVOICE_BODY },
        response: {
          status: 429,
          headers: { "content-type": "application/json" },
          body: { error: "rate_limited" },
        },
      },
    ];
    const proxy = createRunnerMockProxy(cassette);
    const request = {
      method: "POST",
      url: INVOICE_URL,
      body: INVOICE_BODY,
    };

    expect(proxy.handle({ ...request, node: "Node A", item: 0 }).status).toBe(429);
    expect(proxy.handle({ ...request, node: "Node A", item: 0 }).status).toBe(200);
    expect(proxy.handle({ ...request, node: "Node B", item: 0 }).status).toBe(429);
    expect(proxy.handle({ ...request, node: "Node A", item: 1 }).status).toBe(429);
    expect(proxy.handle({ ...request, node: "Node A", item: 1 }).status).toBe(200);
    expect(proxy.handle({ ...request, caller: "caller-1" }).status).toBe(429);
    expect(proxy.handle({ ...request, caller: "caller-1" }).status).toBe(200);
    expect(proxy.handle({ ...request, caller: "caller-2" }).status).toBe(429);
    expect(proxy.calls.map((call) => call.status)).toEqual([
      429, 200, 429, 429, 200, 429, 200, 429,
    ]);
    expect(proxy.calls.every((call) => call.key === buildCassetteKey("POST", INVOICE_URL, INVOICE_BODY))).toBe(true);
  });

  it("lets an explicit caller override node/item identity", () => {
    const proxy = createRunnerMockProxy([
      {
        request: { method: "GET", url: INVOICE_URL },
        response: { status: 429, body: { error: "rate_limited" } },
      },
    ]);

    expect(
      proxy.handle({ method: "GET", url: INVOICE_URL, node: "Node A", item: 0, caller: "shared" }).status,
    ).toBe(429);
    expect(
      proxy.handle({ method: "GET", url: INVOICE_URL, node: "Node B", item: 1, caller: "shared" }).status,
    ).toBe(200);
    expect(
      proxy.handle({ method: "GET", url: INVOICE_URL, node: "Node A", item: 0 }).status,
    ).toBe(429);
  });

  it("keeps permanent recorded failures unchanged across repeated matched calls", () => {
    const cassette = [
      {
        request: { method: "POST", url: INVOICE_URL, body: INVOICE_BODY },
        response: {
          status: 400,
          headers: { "content-type": "application/json" },
          body: { error: "bad_request" },
        },
      },
    ];
    const proxy = createRunnerMockProxy(cassette);

    for (const _ of [1, 2]) {
      const response = proxy.handle({
        method: "POST",
        url: INVOICE_URL,
        body: INVOICE_BODY,
      });
      expect(response).toEqual({
        status: 400,
        body: { error: "bad_request" },
        headers: { "content-type": "application/json" },
      });
    }
    expect(proxy.calls.map((call) => call.status)).toEqual([400, 400]);
    expect(proxy.stats()).toMatchObject({
      mockedCalls: 2,
      violations: 0,
      totalCalls: 2,
    });
  });

  it("never recovers unmatched request violations", () => {
    const cassette = [
      {
        request: { method: "POST", url: INVOICE_URL, body: INVOICE_BODY },
        response: {
          status: 429,
          headers: { "content-type": "application/json" },
          body: { error: "rate_limited" },
        },
      },
    ];
    const proxy = createRunnerMockProxy(cassette);

    for (const _ of [1, 2]) {
      const response = proxy.handle({
        method: "POST",
        url: "https://api.example.test/missing",
        body: INVOICE_BODY,
      });
      expect(response).toEqual({
        status: 599,
        body: UNMATCHED_RESPONSE_BODY,
        headers: { "content-type": "application/json" },
      });
    }
    expect(proxy.stats()).toMatchObject({
      mockedCalls: 0,
      violations: 2,
      totalCalls: 2,
    });
  });

  it("scopes retry recovery per caller over loopback HTTP query and header channels", async () => {
    const server = await startMockProxyServer({
      cassette: [
        {
          request: { method: "POST", url: INVOICE_URL, body: INVOICE_BODY },
          response: {
            status: 429,
            headers: { "content-type": "application/json" },
            body: { error: "rate_limited" },
          },
        },
      ],
    });
    try {
      const base = `${server.url}/__proxy?url=${encodeURIComponent(INVOICE_URL)}`;
      const post = (url: string, headers: Record<string, string> = {}) =>
        fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(INVOICE_BODY),
        });

      const a0First = await post(`${base}&node=Node%20A&item=0`);
      expect(a0First.status).toBe(429);
      const a0Retry = await post(`${base}&node=Node%20A&item=0`);
      expect(a0Retry.status).toBe(200);
      expect(await a0Retry.json()).toEqual({ ok: true, retried: true });

      const b0First = await post(`${base}&node=Node%20B&item=0`);
      expect(b0First.status).toBe(429);

      const headerFirst = await post(base, {
        "x-kintsugi-node": "Node B",
        "x-kintsugi-item": "1",
      });
      expect(headerFirst.status).toBe(429);
      const headerRetry = await post(base, {
        "x-kintsugi-node": "Node B",
        "x-kintsugi-item": "1",
      });
      expect(headerRetry.status).toBe(200);

      const callerFirst = await post(`${base}&caller=worker-1`);
      expect(callerFirst.status).toBe(429);
      const callerRetry = await post(`${base}&caller=worker-1`);
      expect(callerRetry.status).toBe(200);
      const callerOther = await post(`${base}&caller=worker-2`);
      expect(callerOther.status).toBe(429);

      expect(server.report().calls.map((call) => call.status)).toEqual([
        429, 200, 429, 429, 200, 429, 200, 429,
      ]);
    } finally {
      await server.close();
    }
  });

  it("serves health, proxy, and report endpoints over loopback HTTP", async () => {
    const server = await startMockProxyServer({ cassette: invoiceCassette() });
    try {
      const health = await fetch(`${server.url}/__health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true });

      const matched = await fetch(
        `${server.url}/__proxy?url=${encodeURIComponent(INVOICE_URL)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(INVOICE_BODY),
        },
      );
      expect(matched.status).toBe(201);
      expect(matched.headers.get("x-cassette")).toBe("yes");
      expect(await matched.json()).toEqual({ id: "in_1", ok: true });

      const reportResponse = await fetch(`${server.url}/__report`);
      expect(reportResponse.status).toBe(200);
      const report = (await reportResponse.json()) as {
        mockedCalls: number;
        violations: number;
        totalCalls: number;
        calls: unknown[];
      };
      expect(report).toMatchObject({
        mockedCalls: 1,
        violations: 0,
        totalCalls: 1,
      });
      expect(report.calls).toHaveLength(1);

      const unmatched = await fetch(
        `${server.url}/__proxy?url=${encodeURIComponent("https://api.example.test/missing")}`,
        { method: "POST", body: "{}" },
      );
      expect(unmatched.status).toBe(599);
      expect(await unmatched.text()).toBe(UNMATCHED_RESPONSE_BODY);

      expect(server.report()).toMatchObject({
        mockedCalls: 1,
        violations: 1,
        totalCalls: 2,
      });
    } finally {
      await server.close();
    }
  });
});

describe("runner mock proxy source contract", () => {
  const source = readFileSync("runner/src/mock-proxy.ts", "utf8");

  it("looks up cassette entries only through the described request key", () => {
    expect(source).toContain("entries.get(fields.key)");
    expect(source).not.toContain("entries.get(makeKey(");
    expect(source).not.toContain("fields.bodyHash === hashBody(undefined)");
    expect(source.match(/entries\.get\(/g) ?? []).toHaveLength(1);
  });
});
