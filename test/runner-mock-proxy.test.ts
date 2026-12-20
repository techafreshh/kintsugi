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
