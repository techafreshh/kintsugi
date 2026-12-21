import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCassette,
  buildCassetteFromExecution,
  buildCassetteKey,
  Cassette,
  cassetteKey,
  createMockHttpProxy,
  createMockProxy,
  createMockProxyHandler,
  hashBody,
  lookupCassette,
  matchCassette,
  UNMATCHED_RESPONSE_BODY,
  type RecordedHttpExchange,
} from "../apps/server/src/replay/index.js";
import {
  buildReplayReport,
  serializeReplayLogs,
} from "../apps/server/src/replay/report.js";

const INVOICE_URL = "https://api.example.test/invoice";
const INVOICE_BODY = { invoiceId: "inv-1", amount: 42 };
const INVOICE_HASH = hashBody(INVOICE_BODY);

function invoiceExchange(
  overrides: Partial<RecordedHttpExchange> = {},
): RecordedHttpExchange {
  return {
    request: {
      method: "POST",
      url: INVOICE_URL,
      body: INVOICE_BODY,
    },
    response: {
      status: 201,
      headers: { "content-type": "application/json" },
      body: { id: "in_1", ok: true },
    },
    ...overrides,
  };
}

function invoiceCassette(): Cassette {
  return buildCassette([invoiceExchange()]);
}

describe("cassette building and matching", () => {
  it("hashes bodies deterministically and keys requests by method, URL, and body hash", () => {
    const expectedHash = createHash("sha256")
      .update(JSON.stringify(INVOICE_BODY))
      .digest("hex");
    expect(hashBody(INVOICE_BODY)).toBe(expectedHash);
    expect(hashBody(undefined)).toBe(
      createHash("sha256").update("").digest("hex"),
    );
    expect(hashBody("raw text")).toBe(
      createHash("sha256").update("raw text", "utf8").digest("hex"),
    );
    expect(
      cassetteKey("post", INVOICE_URL, INVOICE_BODY),
    ).toBe(`POST:${INVOICE_URL}:${expectedHash}`);
    expect(
      buildCassetteKey({ method: "POST", url: INVOICE_URL, body: INVOICE_BODY }),
    ).toBe(`POST:${INVOICE_URL}:${expectedHash}`);
    expect(cassetteKey({ method: "POST", url: INVOICE_URL, bodyHash: "H" })).toBe(
      `POST:${INVOICE_URL}:H`,
    );
    expect(cassetteKey("POST", INVOICE_URL, expectedHash)).toBe(
      `POST:${INVOICE_URL}:${hashBody(expectedHash)}`,
    );
    expect(cassetteKey("POST", INVOICE_URL, INVOICE_BODY, expectedHash)).toBe(
      `POST:${INVOICE_URL}:${expectedHash}`,
    );
    expect(
      cassetteKey("POST", INVOICE_URL, { method: "POST", url: INVOICE_URL, bodyHash: "H" }),
    ).toBe(`POST:${INVOICE_URL}:H`);
  });

  it("hashes object bodies that merely contain a bodyHash field like match does", () => {
    const bodyWithHashField = { bodyHash: "abc", amount: 1 };
    const cassette = buildCassette([
      {
        request: { method: "POST", url: INVOICE_URL, body: bodyWithHashField },
        response: { status: 201, body: { ok: true } },
      },
    ]);
    const key = `POST:${INVOICE_URL}:${hashBody(bodyWithHashField)}`;
    expect(cassetteKey("POST", INVOICE_URL, bodyWithHashField)).toBe(key);
    expect(cassette.match({ method: "POST", url: INVOICE_URL, body: bodyWithHashField })).not.toBeNull();
    expect(cassette.lookup("POST", INVOICE_URL, bodyWithHashField)).not.toBeNull();
    expect(matchCassette(cassette, "POST", INVOICE_URL, bodyWithHashField)).not.toBeNull();
  });

  it("builds an indexed cassette from nested, flat, and wrapped exchanges", () => {
    const flat: RecordedHttpExchange = {
      method: "POST",
      url: INVOICE_URL,
      bodyHash: INVOICE_HASH,
      status: 202,
      headers: { "x-flat": "yes" },
      body: { accepted: true },
    };
    const wrapped = buildCassette({ responses: [flat] });
    expect(wrapped.size).toBe(1);
    expect(wrapped.length).toBe(1);
    const entry = wrapped.get(`POST:${INVOICE_URL}:${INVOICE_HASH}`);
    expect(entry).toMatchObject({
      method: "POST",
      url: INVOICE_URL,
      bodyHash: INVOICE_HASH,
      body_hash: INVOICE_HASH,
      status: 202,
      headers: { "x-flat": "yes" },
      body: { accepted: true },
    });
    expect(wrapped.match({ method: "POST", url: INVOICE_URL, body: INVOICE_BODY })).toBe(entry);
    expect(wrapped.lookup("POST", INVOICE_URL, INVOICE_BODY)).toBe(entry);
    expect(wrapped.has(`POST:${INVOICE_URL}:${INVOICE_HASH}`)).toBe(true);
    expect([...wrapped]).toHaveLength(1);
    expect(wrapped.toJSON()).toHaveLength(1);
  });

  it("supports keyed cassette maps and explicit body hash precedence over body", () => {
    const key = `POST:${INVOICE_URL}:${INVOICE_HASH}`;
    const keyed = buildCassette({
      [key]: {
        status: 200,
        headers: { "content-type": "application/json" },
        body: { keyed: true },
      },
    });
    expect(keyed.size).toBe(1);
    expect(keyed.match({ method: "POST", url: INVOICE_URL, body: INVOICE_BODY })).toMatchObject({
      status: 200,
      body: { keyed: true },
    });

    const explicit = buildCassette([
      {
        method: "POST",
        url: INVOICE_URL,
        bodyHash: "explicit-hash",
        body: { ignoredForHashing: true },
        status: 200,
        responseBody: { matched: true },
      },
    ]);
    expect(
      explicit.match({
        method: "POST",
        url: INVOICE_URL,
        bodyHash: "explicit-hash",
      }),
    ).toMatchObject({ key: `POST:${INVOICE_URL}:explicit-hash` });
    expect(
      explicit.match({ method: "POST", url: INVOICE_URL, body: INVOICE_BODY }),
    ).toBeNull();
  });

  it("uses last-write-wins for duplicate keys and skips unusable entries", () => {
    const cassette = buildCassette([
      invoiceExchange(),
      {
        method: "POST",
        url: INVOICE_URL,
        bodyHash: INVOICE_HASH,
        status: 500,
        body: { stale: true },
      },
      { request: { method: "POST" }, response: { status: 200 } },
      {},
    ]);
    expect(cassette.size).toBe(1);
    expect(cassette.entries).toHaveLength(1);
    expect(
      cassette.match({ method: "POST", url: INVOICE_URL, body: INVOICE_BODY }),
    ).toMatchObject({ status: 500, body: { stale: true } });
  });

  it("extracts n8n execution runData responses using workflow node request metadata", () => {
    const workflow = {
      nodes: [
        {
          name: "Create Invoice",
          type: "n8n-nodes-base.httpRequest",
          parameters: {
            method: "POST",
            url: INVOICE_URL,
            jsonBody: JSON.stringify(INVOICE_BODY),
          },
        },
        {
          name: "Set Values",
          type: "n8n-nodes-base.set",
          parameters: {},
        },
      ],
    };
    const execution = {
      data: {
        resultData: {
          runData: {
            "Create Invoice": [
              {
                executionStatus: "success",
                data: {
                  main: [
                    [
                      {
                        json: {
                          statusCode: 201,
                          headers: { "content-type": "application/json" },
                          body: { id: "in_1" },
                        },
                      },
                    ],
                  ],
                },
              },
            ],
            "Set Values": [
              {
                executionStatus: "success",
                data: { main: [[{ json: { statusCode: 200, body: { unrelated: true } } }]] },
              },
            ],
          },
        },
      },
    };
    const cassette = buildCassetteFromExecution(execution, workflow);
    expect(cassette.size).toBe(1);
    expect(
      cassette.match({ method: "POST", url: INVOICE_URL, body: INVOICE_BODY }),
    ).toMatchObject({ status: 201, body: { id: "in_1" } });

    const wrapped = buildCassette({ execution, workflow });
    expect(wrapped.match({ method: "POST", url: INVOICE_URL, body: INVOICE_BODY })).not.toBeNull();
  });

  it("supports matchCassette and lookupCassette module helpers", () => {
    const cassette = invoiceCassette();
    const request = { method: "post", url: INVOICE_URL, body: INVOICE_BODY };
    expect(matchCassette(cassette, request)).toMatchObject({ status: 201 });
    expect(lookupCassette(request, cassette)).toMatchObject({ status: 201 });
    expect(matchCassette([invoiceExchange()], request)).toMatchObject({ status: 201 });
    expect(matchCassette(cassette, { method: "GET", url: INVOICE_URL })).toBeNull();
    expect(lookupCassette(cassette, {})).toBeNull();
  });
});

describe("mock HTTP proxy", () => {
  it("returns recorded status, body, and headers for a matched request and logs it", () => {
    const proxy = createMockProxy(invoiceCassette());
    const response = proxy.handle({
      method: "post",
      url: INVOICE_URL,
      body: INVOICE_BODY,
    });
    expect(response).toEqual({
      status: 201,
      body: { id: "in_1", ok: true },
      headers: { "content-type": "application/json" },
    });
    expect(proxy.calls).toHaveLength(1);
    expect(proxy.requestLog).toHaveLength(1);
    expect(proxy.logs).toHaveLength(1);
    expect(proxy.calls[0]).toMatchObject({
      method: "POST",
      url: INVOICE_URL,
      bodyHash: INVOICE_HASH,
      body_hash: INVOICE_HASH,
      matched: true,
      status: 201,
    });
    expect(proxy.mockedCalls).toBe(1);
    expect(proxy.mocked_calls).toBe(1);
    expect(proxy.violations).toBe(0);
    expect(proxy.violationRecords).toEqual([]);
  });

  it("accepts a cassette directly, an options object, or raw exchanges", () => {
    const request = { method: "POST", url: INVOICE_URL, body: INVOICE_BODY };
    for (const input of [
      invoiceCassette(),
      { cassette: invoiceCassette() },
      { cassettes: [invoiceExchange()] },
      { recorded: [invoiceExchange()] },
      { entries: [invoiceExchange()] },
      { responses: [invoiceExchange()] },
      [invoiceExchange()],
    ]) {
      const proxy = createMockHttpProxy(input);
      expect(proxy.handle(request).status).toBe(201);
      expect(proxy.mockedCalls).toBe(1);
    }
  });

  it("returns 599 and records one violation for an unmatched request", () => {
    const proxy = createMockProxy(invoiceCassette());
    const response = proxy.handle({
      method: "POST",
      url: "https://api.example.test/other",
      body: INVOICE_BODY,
    });
    expect(response.status).toBe(599);
    expect(response.headers).toEqual({ "content-type": "application/json" });
    expect(response.body).toBe(UNMATCHED_RESPONSE_BODY);
    expect(JSON.parse(String(response.body))).toEqual({
      error: "unmatched_request",
      violation: true,
    });
    expect(proxy.violations).toBe(1);
    expect(proxy.violationRecords).toHaveLength(1);
    expect(proxy.violationRecords[0]).toMatchObject({
      method: "POST",
      url: "https://api.example.test/other",
      bodyHash: INVOICE_HASH,
      reason: "unmatched_request",
      status: 599,
    });
    expect(proxy.logs).toHaveLength(1);
    expect(proxy.logs[0]).toMatchObject({ matched: false, status: 599 });
  });

  it("misses on method, URL, or body hash mismatch and never throws on malformed input", () => {
    const proxy = createMockProxy(invoiceCassette());
    for (const request of [
      { method: "PUT", url: INVOICE_URL, body: INVOICE_BODY },
      { method: "POST", url: "https://api.example.test/invoice/2", body: INVOICE_BODY },
      { method: "POST", url: INVOICE_URL, body: { invoiceId: "inv-2", amount: 42 } },
      { method: "POST", url: INVOICE_URL },
      {},
      null,
      undefined,
      "not-a-request",
    ]) {
      const response = proxy.handle(request);
      expect(response.status).toBe(599);
    }
    expect(proxy.violations).toBe(8);
    expect(proxy.violationRecords).toHaveLength(8);
    expect(proxy.mockedCalls).toBe(0);
    expect(proxy.calls).toHaveLength(8);
  });

  it("builds report counts from both the proxy and its report input", () => {
    const proxy = createMockProxy(invoiceCassette());
    proxy.handle({ method: "POST", url: INVOICE_URL, body: INVOICE_BODY });
    proxy.handle({ method: "GET", url: "https://api.example.test/unmatched" });

    const direct = buildReplayReport(proxy);
    const viaInput = buildReplayReport(proxy.toReportInput());
    for (const report of [direct, viaInput]) {
      expect(report.mockedCalls).toBe(1);
      expect(report.mocked_calls).toBe(1);
      expect(report.violations).toBe(1);
      expect(report.outcome).toBe("failed");
      expect(report.logs).toHaveLength(2);
    }
    const logs = serializeReplayLogs(direct, {
      replayId: "replay-1",
      tenantId: "11111111-1111-4111-8111-111111111111",
    });
    expect(logs).toContain('"mocked_calls":1');
    expect(logs).toContain('"violations":1');
    expect(logs).toContain('"outcome":"failed"');

    const clean = createMockProxy(invoiceCassette());
    clean.handle({ method: "POST", url: INVOICE_URL, body: INVOICE_BODY });
    expect(clean.violations).toBe(0);
    expect(buildReplayReport(clean).outcome).toBe("passed");
  });

  it("performs no live egress on a cassette miss", () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    const spy = (async () => {
      fetchCalls += 1;
      throw new Error("live egress attempted");
    }) as typeof fetch;
    Object.defineProperty(globalThis, "fetch", {
      value: spy,
      configurable: true,
      writable: true,
    });
    try {
      const proxy = createMockProxy(invoiceCassette());
      const response = proxy.handle({
        method: "POST",
        url: "https://api.example.test/unmatched",
        body: INVOICE_BODY,
      });
      expect(response.status).toBe(599);
      expect(fetchCalls).toBe(0);
      expect(proxy.violations).toBe(1);
    } finally {
      Object.defineProperty(globalThis, "fetch", {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
    }
  });

  it("exposes stats, resets logs and violations, and counts repeated matched calls", () => {
    const proxy = createMockProxy(invoiceCassette());
    const request = { method: "POST", url: INVOICE_URL, body: INVOICE_BODY };
    expect(proxy.handle(request).status).toBe(201);
    expect(proxy.handle(request).status).toBe(201);
    expect(proxy.handle({ method: "GET", url: INVOICE_URL })).toBeTruthy();
    expect(proxy.stats()).toMatchObject({
      mockedCalls: 2,
      mocked_calls: 2,
      violations: 1,
      totalCalls: 3,
    });
    proxy.reset();
    expect(proxy.calls).toHaveLength(0);
    expect(proxy.logs).toHaveLength(0);
    expect(proxy.violationRecords).toHaveLength(0);
    expect(proxy.mockedCalls).toBe(0);
    expect(proxy.violations).toBe(0);
    expect(proxy.stats().totalCalls).toBe(0);
  });

  it("exposes a pure handler function with a proxy property", () => {
    const handler = createMockProxyHandler(invoiceCassette());
    const response = handler({
      method: "POST",
      url: INVOICE_URL,
      body: INVOICE_BODY,
    });
    expect(response.status).toBe(201);
    expect(handler.proxy.mockedCalls).toBe(1);
    expect(handler.handle).toBe(handler.proxy.handle);
    expect(handler.handleRequest).toBe(handler.proxy.handleRequest);
    expect(handler.violations).toBe(0);
    expect(handler.logs).toHaveLength(1);
  });

  it("uses shared request field normalization on the proxy path", () => {
    const proxy = createMockProxy(invoiceCassette());
    expect(proxy.handle({ verb: "POST", url: INVOICE_URL, body: INVOICE_BODY }).status).toBe(201);
    expect(
      proxy.handle({ method: "POST", url: INVOICE_URL, requestBodyHash: INVOICE_HASH }).status,
    ).toBe(201);
    expect(proxy.mockedCalls).toBe(2);
  });
});

describe("mock proxy module purity", () => {
  it("has no network, framework, or SQL imports and no live fetch calls", () => {
    for (const file of ["cassettes.ts", "cassette-core.ts", "cassette-extract.ts", "mock-proxy.ts"]) {
      const source = readFileSync(`apps/server/src/replay/${file}`, "utf8");
      expect(source).not.toMatch(
        /from\s+["'](?:node:)?(?:http|https|http2|net|tls|dgram|dns)["']/,
      );
      expect(source).not.toMatch(/from\s+["'](?:undici|node-fetch|axios|got)["']/);
      expect(source).not.toMatch(/from\s+["'](?:hono|pg|pg-boss)["']/);
      expect(source).not.toMatch(/\b(?:globalThis\.)?fetch\s*\(/);
    }
  });
});
