import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
  htmlContentSecurityPolicy,
  htmlContentSecurityPolicyForHtml,
} from "@kintsugi/shared";
import { createApp as createServerApp } from "../apps/server/src/app.js";
import { createApp as createReceiverApp } from "../src/receiver/app.js";
import { loadSettings } from "../src/config/settings.js";
import { createChaosApp } from "../src/mockupstream/app.js";
import { openStore, type Store } from "../src/store/store.js";

/**
 * Contract tests for issue #129: every HTTP surface emits a strict CSP,
 * HTML inline blocks are allowlisted only by exact SHA-256 hashes, the legacy
 * dashboard is the only surface permitted the pinned htmx CDN origin,
 * production policies never contain unsafe keywords or wildcards, and the
 * development CSP is verified against a live `next dev` process rather than
 * pinned only by source text.
 */

const UNSAFE_TOKENS = ["'unsafe-inline'", "'unsafe-eval'", "*"];
const DEV_CONTENT_SECURITY_POLICY =
  "default-src 'self'; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
  "style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; " +
  "font-src 'self'; " +
  "connect-src 'self' ws: wss:; " +
  "media-src 'none'; " +
  "object-src 'none'; " +
  "base-uri 'self'; " +
  "form-action 'self'; " +
  "frame-ancestors 'none'";

function expectStrictPolicy(policy: string): void {
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  for (const token of UNSAFE_TOKENS) expect(policy).not.toContain(token);
}

function tokenFor(content: string): string {
  return `'sha256-${createHash("sha256").update(content).digest("base64")}'`;
}

const openStores: Store[] = [];
const tempDirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(() => {
  while (openStores.length > 0) openStores.pop()?.close();
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  while (children.length > 0) {
    const child = children.pop();
    if (child !== undefined) stopChild(child);
  }
});

function makeReceiverApp(webRoots: string[]): Hono {
  const settings = loadSettings({ ...process.env });
  const store = openStore(":memory:");
  openStores.push(store);
  return createReceiverApp({ store, settings, webRoots });
}

function makeWebExportFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-csp-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "index.html"),
    "<!DOCTYPE html><html><head><title>Kintsugi</title>" +
      "<style>body{margin:0}</style>" +
      '<script>window.__kintsugiShell = "ready";</script>' +
      '<script src="/assets/app.js"></script></head>' +
      "<body>Repair operator console</body></html>",
  );
  mkdirSync(join(dir, "failures"), { recursive: true });
  writeFileSync(
    join(dir, "failures", "index.html"),
    "<!DOCTYPE html><html><body>Open failure queue</body></html>",
  );
  writeFileSync(join(dir, "healthz"), '{"ok":true}');
  return dir;
}

/** Reserve a loopback port, release it, and hand it to the spawned server. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close(() => reject(new Error("no tcp address")));
        return;
      }
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
}

/** Kill a detached dev server and its descendants so no Next process leaks. */
function stopChild(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform !== "win32" && child.pid !== undefined) {
    try {
      process.kill(-child.pid, "SIGKILL");
      return;
    } catch {
      // Group already gone; fall back to the direct child handle.
    }
  }
  child.kill("SIGKILL");
}

/** Poll `/healthz` until Next dev serves, surfacing early exits and logs. */
async function waitForNextDev(child: ChildProcess, port: number): Promise<void> {
  let logs = "";
  const capture = (chunk: Buffer): void => {
    logs = (logs + chunk.toString()).slice(-8000);
  };
  child.stdout?.on("data", capture);
  child.stderr?.on("data", capture);

  let exitReason: string | null = null;
  child.once("exit", (code, signal) => {
    exitReason = `next dev exited early (code=${String(code)}, signal=${String(signal)})`;
  });
  child.once("error", (error) => {
    exitReason = `next dev failed to spawn: ${error.message}`;
  });

  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (exitReason !== null) throw new Error(`${exitReason}\n${logs}`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`, {
        redirect: "manual",
        signal: AbortSignal.timeout(1000),
      });
      if (res.status === 200) return;
    } catch {
      // Not accepting requests yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timed out waiting for next dev on port ${port}\n${logs}`);
}

describe("shared CSP contract", () => {
  it("keeps the API policy same-origin and free of unsafe keywords or wildcards", () => {
    expect(CONTENT_SECURITY_POLICY_HEADER).toBe("Content-Security-Policy");
    expectStrictPolicy(API_CONTENT_SECURITY_POLICY);
    expect(API_CONTENT_SECURITY_POLICY).toContain("script-src 'self'");
    expect(API_CONTENT_SECURITY_POLICY).toContain("base-uri 'none'");
    expect(API_CONTENT_SECURITY_POLICY).toContain("form-action 'none'");
  });

  it("builds HTML policies from supplied hashes and exact extra script origins", () => {
    const scriptHash = tokenFor("window.__cspTest = 1;");
    const styleHash = tokenFor("body{margin:0}");
    const policy = htmlContentSecurityPolicy({
      scriptHashes: [scriptHash, scriptHash],
      styleHashes: [styleHash],
      scriptOrigins: ["https://unpkg.com"],
    });
    expectStrictPolicy(policy);
    expect(policy).toContain(`script-src 'self' https://unpkg.com ${scriptHash}`);
    expect(policy).toContain(`style-src 'self' ${styleHash}`);
    expect(policy.split(scriptHash)).toHaveLength(2);
  });

  it("derives HTML policies from inline blocks while skipping external scripts", () => {
    const html =
      '<script>window.__cspTest = 1;</script>' +
      '<script>window.__cspTest = 1;</script>' +
      '<script src="/app.js"></script>' +
      "<style>body{margin:0}</style>";
    const policy = htmlContentSecurityPolicyForHtml(html, {
      hash: tokenFor,
      scriptOrigins: ["https://unpkg.com"],
    });
    expect(policy).toBe(
      htmlContentSecurityPolicy({
        scriptHashes: [tokenFor("window.__cspTest = 1;")],
        styleHashes: [tokenFor("body{margin:0}")],
        scriptOrigins: ["https://unpkg.com"],
      }),
    );
    expect(policy).not.toContain(tokenFor(""));
  });

  it("stays a pure shared module with no Node or framework imports", () => {
    const source = readFileSync("packages/shared/src/security.ts", "utf8");
    expect(source).not.toMatch(/from ["']node:/);
    expect(source).not.toMatch(/from ["'](hono|next|react|pg|@base-ui)/);
  });
});

describe("v2 API CSP", () => {
  it("sets the strict API policy on /healthz, 404 fallbacks, and 500 fallbacks", async () => {
    const app = createServerApp();
    app.get("/boom", (): Response => {
      throw new Error("boom");
    });
    const health = await app.request("/healthz");
    expect(health.status).toBe(200);
    expect(health.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);

    const missing = await app.request("/nope");
    expect(missing.status).toBe(404);
    expect(missing.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);

    const failed = await app.request("/boom");
    expect(failed.status).toBe(500);
    expect(failed.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
  });
});

describe("legacy receiver CSP", () => {
  it("sets the strict API policy on /healthz and unknown-route 404s", async () => {
    const app = makeReceiverApp([]);
    const health = await app.request("/healthz");
    expect(health.status).toBe(200);
    expect(health.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);

    const missing = await app.request("/nope");
    expect(missing.status).toBe(404);
    expect(missing.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
  });

  it("hash-allowlists the legacy dashboard inline blocks and permits only unpkg", async () => {
    const app = makeReceiverApp([]);
    const res = await app.request("/dashboard");
    expect(res.status).toBe(200);
    const html = await res.text();
    const csp = res.headers.get(CONTENT_SECURITY_POLICY_HEADER) ?? "";
    expectStrictPolicy(csp);
    expect(csp).toContain("https://unpkg.com");

    const scriptHashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
      .filter((match) => !/(?:^|\s)src\s*=/i.test(match[1] ?? ""))
      .map((match) => tokenFor(match[2] ?? ""));
    const styleHashes = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map(
      (match) => tokenFor(match[1] ?? ""),
    );
    expect(scriptHashes.length).toBeGreaterThan(0);
    expect(styleHashes.length).toBeGreaterThan(0);
    for (const token of [...scriptHashes, ...styleHashes]) {
      expect(csp).toContain(token);
    }
  });

  it("hash-allowlists static export HTML without permitting third-party origins", async () => {
    const app = makeReceiverApp([makeWebExportFixture()]);
    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const expectedCsp = htmlContentSecurityPolicy({
      scriptHashes: [tokenFor('window.__kintsugiShell = "ready";')],
      styleHashes: [tokenFor("body{margin:0}")],
    });
    const csp = res.headers.get(CONTENT_SECURITY_POLICY_HEADER) ?? "";
    expect(csp).toBe(expectedCsp);
    expectStrictPolicy(csp);
    expect(csp).not.toContain("https://unpkg.com");
    // External script tags are not hashed as if they were empty inline blocks.
    expect(csp).not.toContain(tokenFor(""));
    expect(await res.text()).toContain("Repair operator console");

    const head = await app.request("/", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(expectedCsp);

    const health = await app.request("/healthz");
    expect(health.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
    const missing = await app.request("/nope");
    expect(missing.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
  });
});

describe("mock upstream CSP", () => {
  it("sets the strict API policy on routes, 404s, and 500 fallbacks", async () => {
    const app = createChaosApp();
    app.get("/boom", (): Response => {
      throw new Error("boom");
    });
    for (const path of ["/healthz", "/api/users", "/chaos", "/nope"]) {
      const res = await app.request(path);
      expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER), path).toBe(API_CONTENT_SECURITY_POLICY);
    }
    const failed = await app.request("/boom");
    expect(failed.status).toBe(500);
    expect(failed.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(API_CONTENT_SECURITY_POLICY);
  });
});

describe("Next.js dev CSP", () => {
  it(
    "serves the development CSP on real next dev responses",
    async () => {
      const nextDir = dirname(createRequire(import.meta.url).resolve("next/package.json"));
      const webDir = fileURLToPath(new URL("../apps/web", import.meta.url));
      const nextEnvPath = join(webDir, "next-env.d.ts");
      const nextEnvBefore = readFileSync(nextEnvPath, "utf8");
      const port = await freePort();
      const child = spawn(
        process.execPath,
        [join(nextDir, "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "-p", String(port)],
        {
          cwd: webDir,
          env: {
            ...process.env,
            NODE_ENV: "development",
            PORT: String(port),
            NEXT_TELEMETRY_DISABLED: "1",
          },
          stdio: ["ignore", "pipe", "pipe"],
          detached: process.platform !== "win32",
        },
      );
      children.push(child);
      try {
        await waitForNextDev(child, port);

        const health = await fetch(`http://127.0.0.1:${port}/healthz`, { redirect: "manual" });
        expect(health.status).toBe(200);
        expect(health.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(DEV_CONTENT_SECURITY_POLICY);

        const root = await fetch(`http://127.0.0.1:${port}/`, { redirect: "manual" });
        expect(root.status).toBe(200);
        expect(root.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(DEV_CONTENT_SECURITY_POLICY);
        expect(await root.text()).toContain("Kintsugi");

        const head = await fetch(`http://127.0.0.1:${port}/healthz`, {
          method: "HEAD",
          redirect: "manual",
        });
        expect(head.status).toBe(200);
        expect(head.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(DEV_CONTENT_SECURITY_POLICY);

        expect(DEV_CONTENT_SECURITY_POLICY).not.toBe(API_CONTENT_SECURITY_POLICY);
        expect(DEV_CONTENT_SECURITY_POLICY).not.toContain("*");
        expect(DEV_CONTENT_SECURITY_POLICY).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
      } finally {
        stopChild(child);
        // `next dev` rewrites next-env.d.ts to `.next/dev` paths; restore it so
        // the runtime test leaves the tracked workspace unchanged.
        writeFileSync(nextEnvPath, nextEnvBefore);
      }
    },
    120_000,
  );
});
