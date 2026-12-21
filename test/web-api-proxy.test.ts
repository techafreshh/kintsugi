import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import {
  createServer as createHttpServer,
  type IncomingHttpHeaders,
} from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";

/**
 * Behavior and static-host contracts for issue #385: the standalone web export
 * host proxies `/api` and `/hooks` to the configured API origin so Compose's
 * `http://127.0.0.1:3000/demo` loads `/api/demo` from the web origin instead
 * of hitting a static 404.
 */

interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

interface FakeApi {
  url: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

interface ApiProxyModule {
  DEFAULT_API_PROXY_TARGET: string;
  resolveApiProxyTarget(env?: Record<string, string | undefined>): string;
  isApiProxyPath(pathname: string): boolean;
}

const tempDirs: string[] = [];
const children: ChildProcess[] = [];
const fakeApis: FakeApi[] = [];
let apiProxy: ApiProxyModule;

const PROXY_ENV_KEYS = [
  "KINTSUGI_API_URL",
  "KINTSUGI_API_PROXY_URL",
  "KINTSUGI_API_BASE_URL",
  "API_PROXY_TARGET",
  "API_URL",
];

beforeAll(async () => {
  const moduleUrl = pathToFileURL(resolvePath("apps/web/scripts/api-proxy.mjs")).href;
  apiProxy = (await import(moduleUrl)) as ApiProxyModule;
});

afterEach(async () => {
  while (children.length > 0) children.pop()?.kill("SIGKILL");
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
  while (fakeApis.length > 0) {
    await fakeApis.pop()?.close();
  }
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close(() => reject(new Error("no tcp address")));
        return;
      }
      probe.close(() => resolve(address.port));
    });
  });
}

function waitForListen(child: ChildProcess, needle: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout waiting for "${needle}"`)),
      5000,
    );
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes(needle)) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`process exited early with code ${String(code)}`));
    });
  });
}

function makeExportFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-api-proxy-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "index.html"),
    "<!DOCTYPE html><html><body>Landing fixture</body></html>",
  );
  mkdirSync(join(dir, "demo"), { recursive: true });
  writeFileSync(
    join(dir, "demo", "index.html"),
    "<!DOCTYPE html><html><body>Demo fixture</body></html>",
  );
  writeFileSync(join(dir, "healthz"), '{"ok":true}');
  return dir;
}

function cleanProxyEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of PROXY_ENV_KEYS) delete env[key];
  return env;
}

async function startWebServer(options: {
  fixture: string;
  apiUrl?: string;
}): Promise<{ port: number; child: ChildProcess }> {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    ...cleanProxyEnv(),
    PORT: String(port),
    KINTSUGI_WEB_EXPORT_DIR: options.fixture,
  };
  if (options.apiUrl !== undefined) env.KINTSUGI_API_URL = options.apiUrl;
  const child = spawn(process.execPath, ["apps/web/scripts/serve-export.mjs"], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  await waitForListen(child, "listening");
  return { port, child };
}

async function startFakeApi(): Promise<FakeApi> {
  const requests: RecordedRequest[] = [];
  const server = createHttpServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      requests.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body,
      });
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname === "/api/demo" && req.method === "GET") {
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "x-api-test": "demo",
          "set-cookie": [
            "kintsugi_session=session-token; Path=/; HttpOnly",
            "kintsugi_session_hint=1; Path=/",
          ],
        });
        res.end(
          JSON.stringify({
            ok: true,
            tenant: { slug: "demo", name: "Demo" },
            failures: [],
          }),
        );
        return;
      }
      if (pathname === "/api/auth/login" && req.method === "POST") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, echo: JSON.parse(body || "{}") }));
        return;
      }
      if (pathname === "/metrics" && req.method === "GET") {
        res.writeHead(200, {
          "content-type": "text/plain; version=0.0.4; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(
          '# HELP kintsugi_http_requests_total Total HTTP requests received by the Kintsugi API.\n' +
            "# TYPE kintsugi_http_requests_total counter\n" +
            'kintsugi_http_requests_total{method="GET"} 1\n',
        );
        return;
      }
      if (pathname === "/api/custom-csp") {
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'",
        });
        res.end('{"ok":true}');
        return;
      }
      if (pathname.startsWith("/hooks/") && req.method === "POST") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, hook: true }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "not_found" }));
    });
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("expected a TCP address");
  }
  let closed: Promise<void> | null = null;
  const api: FakeApi = {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close() {
      if (closed === null) {
        closed = new Promise<void>((resolveClose) => {
          server.closeAllConnections();
          server.close(() => resolveClose());
        });
      }
      return closed;
    },
  };
  fakeApis.push(api);
  return api;
}

describe("api proxy target and path helpers", () => {
  it("defaults to the local API when env values are missing, blank, or invalid", () => {
    expect(apiProxy.DEFAULT_API_PROXY_TARGET).toBe("http://127.0.0.1:8080");
    expect(apiProxy.resolveApiProxyTarget({})).toBe("http://127.0.0.1:8080");
    expect(
      apiProxy.resolveApiProxyTarget({ KINTSUGI_API_URL: "   " }),
    ).toBe("http://127.0.0.1:8080");
    expect(
      apiProxy.resolveApiProxyTarget({
        KINTSUGI_API_URL: "not-a-url",
        API_PROXY_TARGET: "ftp://example.com",
      }),
    ).toBe("http://127.0.0.1:8080");
  });

  it("prefers the canonical env name, trims values, and falls through aliases on invalid values", () => {
    expect(
      apiProxy.resolveApiProxyTarget({
        KINTSUGI_API_URL: " http://canonical:8080 ",
        KINTSUGI_API_PROXY_URL: "http://alias:8080",
      }),
    ).toBe("http://canonical:8080");
    expect(
      apiProxy.resolveApiProxyTarget({
        KINTSUGI_API_URL: "mailto:nope@example.com",
        KINTSUGI_API_PROXY_URL: "https://proxy.example.com:9443",
      }),
    ).toBe("https://proxy.example.com:9443");
    expect(
      apiProxy.resolveApiProxyTarget({
        KINTSUGI_API_PROXY_URL: "bad",
        KINTSUGI_API_BASE_URL: "http://base:8080",
        API_PROXY_TARGET: "http://target:8080",
        API_URL: "http://api:8080",
      }),
    ).toBe("http://base:8080");
    expect(
      apiProxy.resolveApiProxyTarget({
        KINTSUGI_API_BASE_URL: "",
        API_PROXY_TARGET: "   ",
        API_URL: "http://api-env:8080",
      }),
    ).toBe("http://api-env:8080");
  });

  it("matches exact /metrics plus exact or slash-delimited /api and /hooks paths", () => {
    for (const path of [
      "/metrics",
      "/api",
      "/api/",
      "/api/demo",
      "/api/auth/login",
      "/hooks",
      "/hooks/",
      "/hooks/hook-token",
    ]) {
      expect(apiProxy.isApiProxyPath(path), path).toBe(true);
    }
    for (const path of [
      "/",
      "/healthz",
      "/demo",
      "/apiary",
      "/apis/demo",
      "/api-docs",
      "/ap",
      "/hooksx",
      "/hook",
      "/hooks-token",
      "/metrics/",
      "/metricsx",
    ]) {
      expect(apiProxy.isApiProxyPath(path), path).toBe(false);
    }
  });
});

describe("standalone export server API proxy", () => {
  it("proxies /api and /hooks with method, query, body, headers, cookies, and CSP", async () => {
    const api = await startFakeApi();
    const fixture = makeExportFixture();
    const { port } = await startWebServer({ fixture, apiUrl: api.url });
    const webOrigin = `http://127.0.0.1:${port}`;

    const demo = await fetch(`${webOrigin}/api/demo?source=web`, {
      headers: {
        accept: "application/json",
        cookie: "kintsugi_session_hint=1",
        "x-custom-header": "preserved",
      },
    });
    expect(demo.status).toBe(200);
    expect(demo.headers.get("content-type")).toContain("application/json");
    expect(demo.headers.get("x-api-test")).toBe("demo");
    expect(demo.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(demo.headers.getSetCookie()).toEqual([
      "kintsugi_session=session-token; Path=/; HttpOnly",
      "kintsugi_session_hint=1; Path=/",
    ]);
    expect(await demo.json()).toEqual({
      ok: true,
      tenant: { slug: "demo", name: "Demo" },
      failures: [],
    });

    const loginBody = JSON.stringify({
      email: "owner@example.com",
      password: "secret",
    });
    const login = await fetch(`${webOrigin}/api/auth/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-request-id": "req-1",
      },
      body: loginBody,
    });
    expect(login.status).toBe(200);
    expect(await login.json()).toEqual({
      ok: true,
      echo: { email: "owner@example.com", password: "secret" },
    });

    const hookBody = JSON.stringify({ execution_id: "exec-1" });
    const hook = await fetch(`${webOrigin}/hooks/hook-token`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-kintsugi-secret": "hook-secret",
      },
      body: hookBody,
    });
    expect(hook.status).toBe(200);
    expect(await hook.json()).toEqual({ ok: true, hook: true });

    const customCsp = await fetch(`${webOrigin}/api/custom-csp`);
    expect(customCsp.status).toBe(200);
    expect(customCsp.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      "default-src 'none'",
    );

    expect(api.requests).toHaveLength(4);
    const [demoReq, loginReq, hookReq, cspReq] = api.requests;
    expect(demoReq).toMatchObject({
      method: "GET",
      url: "/api/demo?source=web",
      body: "",
    });
    expect(demoReq?.headers.host).toBe(`127.0.0.1:${port}`);
    expect(demoReq?.headers.accept).toBe("application/json");
    expect(demoReq?.headers.cookie).toBe("kintsugi_session_hint=1");
    expect(demoReq?.headers["x-custom-header"]).toBe("preserved");

    expect(loginReq).toMatchObject({
      method: "POST",
      url: "/api/auth/login",
      body: loginBody,
    });
    expect(loginReq?.headers["content-type"]).toContain("application/json");
    expect(loginReq?.headers["x-request-id"]).toBe("req-1");

    expect(hookReq).toMatchObject({
      method: "POST",
      url: "/hooks/hook-token",
      body: hookBody,
    });
    expect(hookReq?.headers["x-kintsugi-secret"]).toBe("hook-secret");

    expect(cspReq).toMatchObject({ method: "GET", url: "/api/custom-csp" });
  });

  it("proxies /metrics to the API with Prometheus text and content type", async () => {
    const api = await startFakeApi();
    const fixture = makeExportFixture();
    const { port } = await startWebServer({ fixture, apiUrl: api.url });
    const webOrigin = `http://127.0.0.1:${port}`;

    const metrics = await fetch(`${webOrigin}/metrics`);
    expect(metrics.status).toBe(200);
    expect(metrics.headers.get("content-type")).toBe(
      "text/plain; version=0.0.4; charset=utf-8",
    );
    expect(metrics.headers.get("cache-control")).toBe("no-store");
    expect(await metrics.text()).toContain(
      'kintsugi_http_requests_total{method="GET"} 1',
    );
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0]).toMatchObject({ method: "GET", url: "/metrics" });
  });

  it("keeps /healthz, static pages, and near-prefix paths local", async () => {
    const api = await startFakeApi();
    const fixture = makeExportFixture();
    const { port } = await startWebServer({ fixture, apiUrl: api.url });
    const webOrigin = `http://127.0.0.1:${port}`;

    const health = await fetch(`${webOrigin}/healthz`);
    expect(health.status).toBe(200);
    expect(health.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(await health.text()).toBe('{"ok":true}');

    const demo = await fetch(`${webOrigin}/demo`);
    expect(demo.status).toBe(200);
    expect(demo.headers.get("content-type")).toContain("text/html");
    expect(await demo.text()).toContain("Demo fixture");

    const apiary = await fetch(`${webOrigin}/apiary`);
    expect(apiary.status).toBe(404);
    expect(await apiary.text()).toBe("Not Found");

    const hooksx = await fetch(`${webOrigin}/hooksx`, { method: "POST" });
    expect(hooksx.status).toBe(405);
    expect(await hooksx.text()).toBe("Method Not Allowed");

    expect(api.requests).toEqual([]);
  });

  it("maps an unreachable upstream to 502 JSON while static routes keep working", async () => {
    const fixture = makeExportFixture();
    const deadPort = await freePort();
    const { port } = await startWebServer({
      fixture,
      apiUrl: `http://127.0.0.1:${deadPort}`,
    });
    const webOrigin = `http://127.0.0.1:${port}`;

    const expectBadGateway = async (response: Response): Promise<void> => {
      expect(response.status).toBe(502);
      expect(response.headers.get("content-type")).toBe(
        "application/json; charset=utf-8",
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
        API_CONTENT_SECURITY_POLICY,
      );
      expect(await response.text()).toBe('{"error":"bad_gateway"}');
    };

    await expectBadGateway(await fetch(`${webOrigin}/api/demo`));
    await expectBadGateway(
      await fetch(`${webOrigin}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );

    const landing = await fetch(`${webOrigin}/`);
    expect(landing.status).toBe(200);
    expect(await landing.text()).toContain("Landing fixture");

    await expectBadGateway(await fetch(`${webOrigin}/api/demo`));
  });
});
