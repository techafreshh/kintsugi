/**
 * Executable drift guard for issue #480: runs the Docker-side
 * `runner/assets/mock-proxy.cjs` asset as a staged standalone Node child
 * process (mirroring the Docker backend's `/tmp/mock-proxy.cjs` invocation) and
 * verifies its loopback HTTP contract in lockstep with `runner/src/mock-proxy.ts`.
 * Parity compares only the report fields the asset and Docker backend share,
 * because the TS mirror additionally exposes `matchedCalls`/`unmatchedCalls`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { freePort } from "./support/spawned-runtime.js";
import {
  startMockProxyServer,
  UNMATCHED_RESPONSE_BODY,
} from "../runner/src/mock-proxy.js";

const ASSET_PATH = fileURLToPath(
  new URL("../runner/assets/mock-proxy.cjs", import.meta.url),
);
const INVOICE_URL = "https://api.example.test/invoice";
const INVOICE_BODY = { invoiceId: "inv-1", amount: 42 };
const RETRY_URL = "https://api.example.test/retry";
const RETRY_BODY = { job: "retry-1" };
const STATUS_URL = "https://api.example.test/status";
const PERMANENT_URL = "https://api.example.test/permanent";
const UNMATCHED_URL = "https://api.example.test/unmatched";
const READY_TIMEOUT_MS = 5_000;
const STOP_GRACE_MS = 1_000;

const tempDirs: string[] = [];
const children: ChildProcess[] = [];

interface AssetProxy {
  url: string;
  child: ChildProcess;
  logs(): string;
  close(): Promise<void>;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function terminateChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const waitForExit = (ms: number): Promise<boolean> =>
    new Promise((resolve) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = (exited: boolean) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        child.off("exit", onExit);
        resolve(exited);
      };
      const onExit = () => finish(true);
      child.once("exit", onExit);
      timer = setTimeout(() => finish(false), ms);
    });
  const graceful = waitForExit(STOP_GRACE_MS);
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  if (await graceful) return;
  const forced = waitForExit(STOP_GRACE_MS);
  try {
    child.kill("SIGKILL");
  } catch {
    return;
  }
  await forced;
}

afterEach(async () => {
  while (children.length > 0) {
    await terminateChild(children.pop() as ChildProcess);
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

async function startAssetProxy(cassette: unknown): Promise<AssetProxy> {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-asset-mock-proxy-"));
  tempDirs.push(dir);
  const assetCopy = join(dir, "mock-proxy.cjs");
  const cassettePath = join(dir, "cassette.json");
  copyFileSync(ASSET_PATH, assetCopy);
  writeFileSync(cassettePath, JSON.stringify(cassette), { mode: 0o644 });
  const port = await freePort();
  const chunks: string[] = [];
  const child = spawn(process.execPath, ["mock-proxy.cjs"], {
    cwd: dir,
    env: {
      ...process.env,
      KINTSUGI_CASSETTE: cassettePath,
      KINTSUGI_PROXY_PORT: String(port),
      KINTSUGI_HOST: "127.0.0.1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  child.stdout?.on("data", (chunk: Buffer) => chunks.push(chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => chunks.push(chunk.toString()));
  const logs = () => chunks.join("");
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `asset exited before listening (code=${String(child.exitCode)}, signal=${String(child.signalCode)})\n${logs()}`,
      );
    }
    try {
      const response = await fetch(`${url}/__health`, {
        signal: AbortSignal.timeout(500),
      });
      if (response.status === 200) {
        const body = (await response.json()) as { ok?: unknown };
        if (body.ok === true) {
          ready = true;
          break;
        }
      }
    } catch {
      // Not listening yet.
    }
    await sleep(25);
  }
  if (!ready) {
    throw new Error(`timed out waiting for asset /__health\n${logs()}`);
  }
  return {
    url,
    child,
    logs,
    close: () => terminateChild(child),
  };
}

function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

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

describe("runner asset mock-proxy executable", () => {
  it("serves matched POST/GET responses, reports, and unknown-path 404", async () => {
    const cassette = [
      ...invoiceCassette(),
      {
        request: { method: "GET", url: STATUS_URL },
        response: {
          status: 200,
          headers: { "content-type": "application/json" },
          body: { healthy: true },
        },
      },
    ];
    const proxy = await startAssetProxy(cassette);
    try {
      const matched = await postJson(
        `${proxy.url}/__proxy?url=${encodeURIComponent(INVOICE_URL)}`,
        INVOICE_BODY,
      );
      expect(matched.status).toBe(201);
      expect(matched.headers.get("x-cassette")).toBe("yes");
      expect(await matched.json()).toEqual({ id: "in_1", ok: true });

      const getResponse = await fetch(
        `${proxy.url}/__proxy?url=${encodeURIComponent(STATUS_URL)}`,
      );
      expect(getResponse.status).toBe(200);
      expect(await getResponse.json()).toEqual({ healthy: true });

      const reportResponse = await fetch(`${proxy.url}/__report`);
      expect(reportResponse.status).toBe(200);
      const report = (await reportResponse.json()) as {
        mockedCalls: number;
        mocked_calls: number;
        violations: number;
        totalCalls: number;
        total_calls: number;
        calls: Array<Record<string, unknown>>;
        violationRecords: unknown[];
      };
      expect(report).toMatchObject({
        mockedCalls: 2,
        mocked_calls: 2,
        violations: 0,
        totalCalls: 2,
        total_calls: 2,
        violationRecords: [],
      });
      expect(report.calls).toHaveLength(2);
      expect(report.calls[0]).toMatchObject({
        method: "POST",
        url: INVOICE_URL,
        key: `POST:${INVOICE_URL}:${sha256(JSON.stringify(INVOICE_BODY))}`,
        matched: true,
        status: 201,
      });
      expect(report.calls[1]).toMatchObject({
        method: "GET",
        url: STATUS_URL,
        key: `GET:${STATUS_URL}:${sha256("")}`,
        matched: true,
        status: 200,
      });

      const stats = (await (await fetch(`${proxy.url}/__stats`)).json()) as {
        mockedCalls: number;
        violations: number;
        totalCalls: number;
        calls: unknown[];
      };
      expect(stats).toMatchObject({
        mockedCalls: 2,
        violations: 0,
        totalCalls: 2,
      });
      expect(stats.calls).toHaveLength(2);

      const missing = await fetch(`${proxy.url}/unknown-route`);
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ error: "not_found" });
    } finally {
      await proxy.close();
    }
  });

  it("records repeated unmatched requests as 599 violations", async () => {
    const proxy = await startAssetProxy(invoiceCassette());
    try {
      for (const _ of [1, 2]) {
        const response = await postJson(
          `${proxy.url}/__proxy?url=${encodeURIComponent(UNMATCHED_URL)}`,
          INVOICE_BODY,
        );
        expect(response.status).toBe(599);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(await response.text()).toBe(UNMATCHED_RESPONSE_BODY);
      }
      const report = (await (
        await fetch(`${proxy.url}/__report`)
      ).json()) as {
        mockedCalls: number;
        violations: number;
        totalCalls: number;
        calls: Array<Record<string, unknown>>;
        logs: unknown[];
        violationRecords: Array<Record<string, unknown>>;
      };
      expect(report).toMatchObject({
        mockedCalls: 0,
        violations: 2,
        totalCalls: 2,
      });
      expect(report.logs).toEqual(report.calls);
      expect(report.violationRecords).toHaveLength(2);
      for (const violation of report.violationRecords) {
        expect(violation).toMatchObject({
          method: "POST",
          url: UNMATCHED_URL,
          reason: "unmatched_request",
          status: 599,
        });
      }
      expect(report.calls).toHaveLength(2);
      for (const call of report.calls) {
        expect(call).toMatchObject({ matched: false, status: 599 });
      }
    } finally {
      await proxy.close();
    }
  });

  it("recovers retryable recorded failures and keeps permanent 4xx stable", async () => {
    const cassette = [
      {
        request: {
          method: "POST",
          url: INVOICE_URL,
          body: INVOICE_BODY,
        },
        response: {
          status: 429,
          headers: { "content-type": "application/json" },
          body: { error: "rate_limited" },
        },
      },
      {
        request: { method: "POST", url: PERMANENT_URL, body: INVOICE_BODY },
        response: {
          status: 400,
          headers: { "content-type": "application/json" },
          body: { error: "bad_request" },
        },
      },
    ];
    const proxy = await startAssetProxy(cassette);
    try {
      const first = await postJson(
        `${proxy.url}/__proxy?url=${encodeURIComponent(INVOICE_URL)}`,
        INVOICE_BODY,
      );
      expect(first.status).toBe(429);
      expect(await first.json()).toEqual({ error: "rate_limited" });

      const second = await postJson(
        `${proxy.url}/__proxy?url=${encodeURIComponent(INVOICE_URL)}`,
        INVOICE_BODY,
      );
      expect(second.status).toBe(200);
      expect(second.headers.get("content-type")).toBe("application/json");
      expect(await second.json()).toEqual({ ok: true, retried: true });

      for (const _ of [1, 2]) {
        const permanent = await postJson(
          `${proxy.url}/__proxy?url=${encodeURIComponent(PERMANENT_URL)}`,
          INVOICE_BODY,
        );
        expect(permanent.status).toBe(400);
        expect(await permanent.json()).toEqual({ error: "bad_request" });
      }
      const report = (await (
        await fetch(`${proxy.url}/__report`)
      ).json()) as {
        mockedCalls: number;
        violations: number;
        totalCalls: number;
        calls: Array<Record<string, unknown>>;
      };
      expect(report).toMatchObject({
        mockedCalls: 4,
        violations: 0,
        totalCalls: 4,
      });
      expect(report.calls.map((call) => call.status)).toEqual([
        429, 200, 400, 400,
      ]);
      expect(report.calls.every((call) => call.matched === true)).toBe(true);
    } finally {
      await proxy.close();
    }
  });

  it("scopes retry recovery attempts per node/item caller", async () => {
    const proxy = await startAssetProxy([
      {
        request: { method: "POST", url: INVOICE_URL, body: INVOICE_BODY },
        response: {
          status: 429,
          headers: { "content-type": "application/json" },
          body: { error: "rate_limited" },
        },
      },
    ]);
    try {
      const base = `${proxy.url}/__proxy?url=${encodeURIComponent(INVOICE_URL)}`;
      const aFirst = await postJson(`${base}&node=Node%20A&item=0`, INVOICE_BODY);
      expect(aFirst.status).toBe(429);
      const aRetry = await postJson(`${base}&node=Node%20A&item=0`, INVOICE_BODY);
      expect(aRetry.status).toBe(200);
      expect(await aRetry.json()).toEqual({ ok: true, retried: true });

      const bFirst = await postJson(`${base}&node=Node%20B&item=0`, INVOICE_BODY);
      expect(bFirst.status).toBe(429);

      const headerInit = {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-kintsugi-node": "Node A",
          "x-kintsugi-item": "1",
        },
        body: JSON.stringify(INVOICE_BODY),
      };
      const headerFirst = await fetch(base, headerInit);
      expect(headerFirst.status).toBe(429);
      const headerRetry = await fetch(base, headerInit);
      expect(headerRetry.status).toBe(200);
      expect(await headerRetry.json()).toEqual({ ok: true, retried: true });

      const callerFirst = await postJson(`${base}&caller=worker-1`, INVOICE_BODY);
      expect(callerFirst.status).toBe(429);
      const callerRetry = await postJson(`${base}&caller=worker-1`, INVOICE_BODY);
      expect(callerRetry.status).toBe(200);
      const callerOther = await postJson(`${base}&caller=worker-2`, INVOICE_BODY);
      expect(callerOther.status).toBe(429);

      const report = (await (await fetch(`${proxy.url}/__report`)).json()) as {
        mockedCalls: number;
        calls: Array<Record<string, unknown>>;
      };
      expect(report.mockedCalls).toBe(8);
      expect(report.calls.map((call) => call.status)).toEqual([
        429, 200, 429, 429, 200, 429, 200, 429,
      ]);
      const expectedKey = `POST:${INVOICE_URL}:${sha256(JSON.stringify(INVOICE_BODY))}`;
      expect(report.calls.every((call) => call.key === expectedKey)).toBe(true);
    } finally {
      await proxy.close();
    }
  });

  it("accepts query, path-encoded, and header original URL channels", async () => {
    const cassette = [
      {
        request: { method: "GET", url: STATUS_URL },
        response: {
          status: 200,
          headers: { "content-type": "application/json" },
          body: { healthy: true },
        },
      },
    ];
    const proxy = await startAssetProxy(cassette);
    try {
      const requests = [
        fetch(`${proxy.url}/__proxy?url=${encodeURIComponent(STATUS_URL)}`),
        fetch(`${proxy.url}/__proxy/${encodeURIComponent(STATUS_URL)}`),
        fetch(`${proxy.url}/__proxy`, {
          headers: { "x-kintsugi-original-url": STATUS_URL },
        }),
      ];
      for (const response of await Promise.all(requests)) {
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ healthy: true });
      }
      const report = (await (
        await fetch(`${proxy.url}/__report`)
      ).json()) as {
        mockedCalls: number;
        violations: number;
        totalCalls: number;
      };
      expect(report).toMatchObject({
        mockedCalls: 3,
        violations: 0,
        totalCalls: 3,
      });
    } finally {
      await proxy.close();
    }
  });
});

function parityExchanges() {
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
    {
      request: { method: "POST", url: RETRY_URL, body: RETRY_BODY },
      response: {
        status: 429,
        headers: {
          "content-type": "application/json",
          "x-cassette": "retry",
        },
        body: { error: "rate_limited" },
      },
    },
    {
      request: { method: "GET", url: STATUS_URL },
      response: {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-cassette": "status",
        },
        body: { healthy: true },
      },
    },
  ];
}

function keyedCassette() {
  const exchanges = parityExchanges();
  return {
    [`POST:${INVOICE_URL}:${sha256(JSON.stringify(INVOICE_BODY))}`]: {
      response: exchanges[0]!.response,
    },
    [`POST:${RETRY_URL}:${sha256(JSON.stringify(RETRY_BODY))}`]: {
      response: exchanges[1]!.response,
    },
    [`GET:${STATUS_URL}:${sha256("")}`]: {
      response: exchanges[2]!.response,
    },
  };
}

const CASSETTE_SHAPES: Array<[string, unknown]> = [
  ["exchange array", parityExchanges()],
  ["wrapped recordedExchanges", { recordedExchanges: parityExchanges() }],
  ["keyed map with explicit body hashes", keyedCassette()],
];

const SHARED_REPORT_FIELDS = [
  "mockedCalls",
  "mocked_calls",
  "violations",
  "totalCalls",
  "total_calls",
  "calls",
  "logs",
  "violationRecords",
] as const;

async function captureResponse(response: Response) {
  return {
    status: response.status,
    body: await response.text(),
    contentType: response.headers.get("content-type"),
    cassette: response.headers.get("x-cassette"),
  };
}

describe("runner asset mock-proxy parity with TypeScript mirror", () => {
  it("matches caller-scoped retry recovery across distinct node/item and explicit callers", async () => {
    const cassette = parityExchanges();
    const tsProxy = await startMockProxyServer({ cassette });
    const assetProxy = await startAssetProxy(cassette);
    try {
      const retryPath = `/__proxy?url=${encodeURIComponent(RETRY_URL)}`;
      const postInit: RequestInit = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(RETRY_BODY),
      };
      const steps: Array<{ path: string; expectedStatus: number }> = [
        { path: `${retryPath}&node=A&item=0`, expectedStatus: 429 },
        { path: `${retryPath}&node=A&item=0`, expectedStatus: 200 },
        { path: `${retryPath}&node=B&item=0`, expectedStatus: 429 },
        { path: `${retryPath}&node=A&item=0`, expectedStatus: 200 },
        { path: `${retryPath}&node=A&item=1`, expectedStatus: 429 },
        { path: `${retryPath}&node=A&item=1`, expectedStatus: 200 },
        { path: `${retryPath}&caller=worker-1`, expectedStatus: 429 },
        { path: `${retryPath}&caller=worker-1`, expectedStatus: 200 },
        { path: `${retryPath}&caller=worker-2`, expectedStatus: 429 },
      ];
      for (const step of steps) {
        const tsResponse = await fetch(`${tsProxy.url}${step.path}`, postInit);
        const assetResponse = await fetch(`${assetProxy.url}${step.path}`, postInit);
        const [tsCaptured, assetCaptured] = await Promise.all([
          captureResponse(tsResponse),
          captureResponse(assetResponse),
        ]);
        expect(tsCaptured.status).toBe(step.expectedStatus);
        expect(assetCaptured).toEqual(tsCaptured);
      }
      const tsReport = (await (
        await fetch(`${tsProxy.url}/__report`)
      ).json()) as Record<string, unknown>;
      const assetReport = (await (
        await fetch(`${assetProxy.url}/__report`)
      ).json()) as Record<string, unknown>;
      expect(assetReport).toMatchObject({
        mockedCalls: 9,
        violations: 0,
        totalCalls: 9,
      });
      for (const field of SHARED_REPORT_FIELDS) {
        expect(assetReport[field], field).toEqual(tsReport[field]);
      }
    } finally {
      await assetProxy.close();
      await tsProxy.close();
    }
  });

  it.each(CASSETTE_SHAPES)(
    "matches responses and shared report fields for %s",
    async (_name, cassette) => {
      const tsProxy = await startMockProxyServer({ cassette });
      const assetProxy = await startAssetProxy(cassette);
      try {
        const steps: Array<{
          path: string;
          init?: RequestInit;
          expectedStatus: number;
        }> = [
          {
            path: `/__proxy?url=${encodeURIComponent(INVOICE_URL)}`,
            init: {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(INVOICE_BODY),
            },
            expectedStatus: 201,
          },
          {
            path: `/__proxy?url=${encodeURIComponent(RETRY_URL)}`,
            init: {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(RETRY_BODY),
            },
            expectedStatus: 429,
          },
          {
            path: `/__proxy?url=${encodeURIComponent(RETRY_URL)}`,
            init: {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(RETRY_BODY),
            },
            expectedStatus: 200,
          },
          {
            path: `/__proxy?url=${encodeURIComponent(STATUS_URL)}`,
            expectedStatus: 200,
          },
          {
            path: `/__proxy?url=${encodeURIComponent(UNMATCHED_URL)}`,
            init: {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(INVOICE_BODY),
            },
            expectedStatus: 599,
          },
        ];
        for (const step of steps) {
          const tsResponse = await fetch(`${tsProxy.url}${step.path}`, step.init);
          const assetResponse = await fetch(
            `${assetProxy.url}${step.path}`,
            step.init,
          );
          const [tsCaptured, assetCaptured] = await Promise.all([
            captureResponse(tsResponse),
            captureResponse(assetResponse),
          ]);
          expect(tsCaptured.status).toBe(step.expectedStatus);
          expect(assetCaptured).toEqual(tsCaptured);
        }

        const tsReport = (await (
          await fetch(`${tsProxy.url}/__report`)
        ).json()) as Record<string, unknown>;
        const assetReport = (await (
          await fetch(`${assetProxy.url}/__report`)
        ).json()) as Record<string, unknown>;
        expect(assetReport).toMatchObject({
          mockedCalls: 4,
          violations: 1,
          totalCalls: 5,
        });
        for (const field of SHARED_REPORT_FIELDS) {
          expect(assetReport[field], field).toEqual(tsReport[field]);
        }
      } finally {
        await assetProxy.close();
        await tsProxy.close();
      }
    },
  );
});
