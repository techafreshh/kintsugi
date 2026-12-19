import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/receiver/app.js";
import { resolveWebRoots } from "../src/receiver/web-shell.js";
import { loadSettings } from "../src/config/settings.js";
import { openStore, type Store } from "../src/store/store.js";

/**
 * Contract + behavior tests for issue #120: the tour port must serve the v2
 * Next.js static export at `/` (with the legacy htmx dashboard moved to
 * `/dashboard`), and `apps/web/scripts/serve-export.mjs` must serve the same
 * export standalone.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const rootPkg = JSON.parse(read("package.json")) as {
  scripts?: Record<string, string>;
};
const webPkg = JSON.parse(read("apps/web/package.json")) as {
  scripts?: Record<string, string>;
};

const openStores: Store[] = [];
const tempDirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(() => {
  while (openStores.length > 0) openStores.pop()?.close();
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  while (children.length > 0) children.pop()?.kill("SIGKILL");
});

/** Fresh store-backed app per test so suites never share rows. */
function makeApp(webRoots: string[]): Hono {
  const settings = loadSettings({ ...process.env });
  const store = openStore(":memory:");
  openStores.push(store);
  return createApp({ store, settings, webRoots });
}

/** Minimal static export fixture with the v2 shell markers the tour asserts. */
function makeExportFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-web-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "index.html"),
    "<!DOCTYPE html><html><head><title>Kintsugi — repair inbox</title>" +
      '<meta name="application-name" content="kintsugi">' +
      "<style>body{margin:0}</style>" +
      '<script>window.__kintsugiShell = "ready";</script></head>' +
      "<body>Repair operator console Overview Failures Instances Audit Reports Settings</body></html>",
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

/** Spawn a process and resolve once stdout prints its readiness line. */
function waitForListen(child: ChildProcess, needle: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for "${needle}"`)), 5000);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes(needle)) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`process exited early with code ${String(code)}`));
    });
  });
}

describe("static export contract", () => {
  it("configures Next.js for a trailing-slash static export without redirecting dev /healthz", () => {
    const config = read("apps/web/next.config.mjs");
    expect(config).toMatch(/output:\s*["']export["']/);
    expect(config).toContain("trailingSlash: true");
    // Dev/preview readiness probes hit /healthz directly; a 308 to /healthz/
    // leaves the visual tour with zero captureable routes.
    expect(config).toContain("skipTrailingSlashRedirect: true");
  });

  it("copies the web export into dist/public and adds a root start script", () => {
    expect(rootPkg.scripts?.postbuild).toContain("apps/web/out");
    expect(rootPkg.scripts?.postbuild).toContain("dist/public");
    // A fresh copy per build: stale export files must never linger in dist/public.
    expect(rootPkg.scripts?.postbuild).toContain("rm -rf dist/public");
    expect(rootPkg.scripts?.start).toContain("dist/src/receiver/app.js");
  });

  it("points the web start script at the standalone export server", () => {
    expect(read("apps/web/scripts/serve-export.mjs").length).toBeGreaterThan(0);
    expect(webPkg.scripts?.start).toContain("scripts/serve-export.mjs");
  });

  it("ignores the generated export directory", () => {
    expect(read(".gitignore")).toContain("apps/web/out/");
  });

  it("no longer ships a static htmx shell that could shadow the export", () => {
    expect(() => readFileSync("public/index.html")).toThrow();
  });

  it("exports the lowercase kintsugi product token in the root metadata", () => {
    const layout = read("apps/web/app/layout.tsx");
    const metadata = /export const metadata: Metadata = \{[\s\S]*?\n\};/.exec(layout)?.[0] ?? "";
    expect(metadata).toContain('applicationName: "kintsugi"');
    expect(metadata).toContain('title: "Kintsugi — repair inbox"');
    expect(read("apps/web/components/app-shell.tsx")).toContain("Kintsugi");
  });
});

describe("resolveWebRoots", () => {
  it("falls through blank overrides to the default roots", () => {
    const roots = resolveWebRoots({ KINTSUGI_WEB_ROOT: "   " });
    expect(roots.every((root) => root !== "   ")).toBe(true);
  });

  it("uses a non-blank KINTSUGI_WEB_ROOT override when it exists", () => {
    const fixture = makeExportFixture();
    expect(resolveWebRoots({ KINTSUGI_WEB_ROOT: ` ${fixture} ` })).toEqual([fixture]);
  });

  it("drops a nonexistent override", () => {
    expect(resolveWebRoots({ KINTSUGI_WEB_ROOT: "/no/such/kintsugi/root" })).toEqual([]);
  });
});

describe("receiver hosts the v2 web shell", () => {
  it("serves the exported shell at / and /failures", async () => {
    const app = makeApp([makeExportFixture()]);
    const root = await app.request("/");
    expect(root.status).toBe(200);
    expect(root.headers.get("content-type")).toContain("text/html");
    const rootCsp = root.headers.get("content-security-policy") ?? "";
    expect(rootCsp).toContain("default-src 'self'");
    expect(rootCsp).toContain("script-src 'self' 'sha256-0Kvt46orVkfp5dcU2yZPWCumLqKSoxCiiinZs6Y/JeY='");
    expect(rootCsp).toContain("style-src 'self' 'sha256-IAdwN3biDCQ3brrgp1m8kBEsPQYyqfREKOEfeoREopc='");
    expect(rootCsp).not.toContain("https://unpkg.com");
    expect(rootCsp).not.toContain("'unsafe-inline'");
    expect(rootCsp).not.toContain("'unsafe-eval'");
    const rootHtml = await root.text();
    expect(rootHtml).toContain("Kintsugi");
    expect(rootHtml).toContain("kintsugi");
    expect(rootHtml).toContain('<meta name="application-name" content="kintsugi">');
    expect(rootHtml).toContain("Repair operator console");
    expect(rootHtml).toContain("Overview");
    expect(rootHtml).not.toContain("htmx");
    expect(rootHtml).not.toContain("kintsugi dashboard");

    const failures = await app.request("/failures");
    expect(failures.status).toBe(200);
    expect(await failures.text()).toContain("Open failure queue");
  });

  it("keeps /healthz, JSON 404, and the legacy /dashboard intact", async () => {
    const app = makeApp([makeExportFixture()]);
    const health = await app.request("/healthz");
    expect(health.status).toBe(200);
    expect(health.headers.get("content-type")).toContain("application/json");
    const healthCsp = health.headers.get("content-security-policy") ?? "";
    expect(healthCsp).toContain("default-src 'self'");
    expect(healthCsp).not.toContain("'unsafe-inline'");
    expect(healthCsp).not.toContain("'unsafe-eval'");
    expect(await health.text()).toBe('{"ok":true}');

    const missing = await app.request("/nope");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toContain("application/json");
    expect(missing.headers.get("content-security-policy") ?? "").toContain("default-src 'self'");

    const legacy = await app.request("/dashboard");
    expect(legacy.status).toBe(200);
    expect(legacy.headers.get("content-type")).toContain("text/html");
    const legacyCsp = legacy.headers.get("content-security-policy") ?? "";
    expect(legacyCsp).toContain("default-src 'self'");
    expect(legacyCsp).toContain("https://unpkg.com");
    expect(legacyCsp).toContain("'sha256-");
    expect(legacyCsp).not.toContain("'unsafe-inline'");
    expect(await legacy.text()).toContain("kintsugi dashboard");
  });
});

describe("standalone export server", () => {
  it("serves /, /healthz, and 404 over loopback", async () => {
    const fixture = makeExportFixture();
    const port = await freePort();
    const child = spawn(process.execPath, ["apps/web/scripts/serve-export.mjs"], {
      env: { ...process.env, PORT: String(port), KINTSUGI_WEB_EXPORT_DIR: fixture },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    await waitForListen(child, "listening");

    const root = await fetch(`http://127.0.0.1:${port}/`);
    expect(root.status).toBe(200);
    expect(root.headers.get("content-type")).toContain("text/html");
    const rootCsp = root.headers.get("content-security-policy") ?? "";
    expect(rootCsp).toContain("default-src 'self'");
    expect(rootCsp).toContain("script-src 'self' 'sha256-0Kvt46orVkfp5dcU2yZPWCumLqKSoxCiiinZs6Y/JeY='");
    expect(rootCsp).toContain("style-src 'self' 'sha256-IAdwN3biDCQ3brrgp1m8kBEsPQYyqfREKOEfeoREopc='");
    expect(rootCsp).not.toContain("https://unpkg.com");
    expect(rootCsp).not.toContain("'unsafe-inline'");
    expect(rootCsp).not.toContain("'unsafe-eval'");
    expect(rootCsp).not.toContain("*");
    const rootHtml = await root.text();
    expect(rootHtml).toContain("Repair operator console");
    expect(rootHtml).toContain("kintsugi");

    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(health.status).toBe(200);
    expect(health.headers.get("content-type")).toContain("application/json");
    const healthCsp = health.headers.get("content-security-policy") ?? "";
    expect(healthCsp).toContain("default-src 'self'");
    expect(healthCsp).not.toContain("https://unpkg.com");
    expect(healthCsp).not.toContain("'unsafe-inline'");
    expect(healthCsp).not.toContain("'unsafe-eval'");
    expect(await health.text()).toBe('{"ok":true}');

    const missing = await fetch(`http://127.0.0.1:${port}/missing`);
    expect(missing.status).toBe(404);
    const missingCsp = missing.headers.get("content-security-policy") ?? "";
    expect(missingCsp).toContain("default-src 'self'");
    expect(missingCsp).not.toContain("'unsafe-inline'");
    expect(missingCsp).not.toContain("'unsafe-eval'");

    const rejected = await fetch(`http://127.0.0.1:${port}/`, { method: "POST" });
    expect(rejected.status).toBe(405);
    expect(rejected.headers.get("content-security-policy") ?? "").toContain("default-src 'self'");
  });

  it("rejects path traversal attempts with 404", async () => {
    const fixture = makeExportFixture();
    const port = await freePort();
    const child = spawn(process.execPath, ["apps/web/scripts/serve-export.mjs"], {
      env: { ...process.env, PORT: String(port), KINTSUGI_WEB_EXPORT_DIR: fixture },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    await waitForListen(child, "listening");
    const res = await fetch(`http://127.0.0.1:${port}/%2e%2e/%2e%2e/etc/passwd`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-security-policy") ?? "").toContain("default-src 'self'");
  });
});
