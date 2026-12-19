import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
  htmlContentSecurityPolicy,
} from "@kintsugi/shared";
import { createApp as createServerApp } from "../apps/server/src/app.js";
import { createApp as createReceiverApp } from "../src/receiver/app.js";
import { loadSettings } from "../src/config/settings.js";
import { createChaosApp } from "../src/mockupstream/app.js";
import { openStore, type Store } from "../src/store/store.js";

/**
 * Contract tests for issue #129: every HTTP surface emits a strict CSP,
 * HTML inline blocks are allowlisted only by exact SHA-256 hashes, the legacy
 * dashboard is the only surface permitted the pinned htmx CDN origin, and
 * production policies never contain unsafe keywords or wildcards.
 */

const UNSAFE_TOKENS = ["'unsafe-inline'", "'unsafe-eval'", "*"];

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

afterEach(() => {
  while (openStores.length > 0) openStores.pop()?.close();
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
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
    const csp = res.headers.get(CONTENT_SECURITY_POLICY_HEADER) ?? "";
    expectStrictPolicy(csp);
    expect(csp).not.toContain("https://unpkg.com");
    expect(csp).toContain("script-src 'self' 'sha256-0Kvt46orVkfp5dcU2yZPWCumLqKSoxCiiinZs6Y/JeY='");
    expect(csp).toContain("style-src 'self' 'sha256-IAdwN3biDCQ3brrgp1m8kBEsPQYyqfREKOEfeoREopc='");
    // External script tags are not hashed as if they were empty inline blocks.
    expect(csp).not.toContain(tokenFor(""));
    expect(await res.text()).toContain("Repair operator console");

    const head = await app.request("/", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(csp);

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

describe("Next.js dev CSP is development-only", () => {
  it("gates the headers() export behind NODE_ENV development", () => {
    const config = readFileSync("apps/web/next.config.mjs", "utf8");
    expect(config).toContain('process.env.NODE_ENV === "development"');
    expect(config).toMatch(/NODE_ENV === "development"[\s\S]*headers\(\)/);
  });
});
