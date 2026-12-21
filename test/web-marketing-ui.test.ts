import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  isPublicNavActive,
  PUBLIC_NAV_ITEMS,
} from "../apps/web/components/public-nav-items.js";

/**
 * Static contracts and standalone static-host checks for the public landing
 * page, public navigation, and shared public shell (issue #110).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const ROUTE = "apps/web/app/page.tsx";
const FEATURE_DIR = "apps/web/features/marketing";
const FEATURE_FILES = ["landing-page.tsx", "index.ts"] as const;
const NAV_FILES = ["public-nav-items.ts", "public-nav.tsx"] as const;

const tempDirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
  while (children.length > 0) children.pop()?.kill("SIGKILL");
});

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

describe("public landing route and feature contracts", () => {
  it("composes the public landing feature through a thin route outside (app)", () => {
    expect(existsSync(ROUTE)).toBe(true);
    expect(existsSync("apps/web/app/(app)/page.tsx")).toBe(false);
    const source = read(ROUTE);
    expect(source).toContain('from "@/features/marketing"');
    expect(source).toContain("<LandingPage />");
    expect(source).toContain("Kintsugi Cloud");
    expect(source).not.toMatch(/\b(AuthGate|AuthProvider|AppShell|TenantContext)\b/);
    expect(source).not.toMatch(/\b(fetch|useState|useEffect|usePathname)\b/);
    expect(source).not.toContain("/api/");
    expect(source.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("ships the marketing modules under apps/web/features/marketing", () => {
    for (const file of FEATURE_FILES) {
      expect(existsSync(`${FEATURE_DIR}/${file}`), file).toBe(true);
    }
    for (const file of NAV_FILES) {
      expect(existsSync(`apps/web/components/${file}`), file).toBe(true);
    }
    const barrel = read(`${FEATURE_DIR}/index.ts`);
    expect(barrel).toContain("LandingPage");
  });

  it("declares the public navigation labels in exact order with hrefs", () => {
    expect(PUBLIC_NAV_ITEMS.map((item) => item.label)).toEqual([
      "Sign in",
      "Demo",
      "Benchmark",
      "Docs",
    ]);
    expect(PUBLIC_NAV_ITEMS.map((item) => item.href)).toEqual([
      "/login",
      "/demo",
      "/bench",
      "/docs",
    ]);
  });

  it("marks active public paths including trailing slashes and rejects /app", () => {
    expect(isPublicNavActive("/docs", "/docs")).toBe(true);
    expect(isPublicNavActive("/docs", "/docs/")).toBe(true);
    expect(isPublicNavActive("/docs", "/docs/quickstart")).toBe(true);
    expect(isPublicNavActive("/demo", "/demo")).toBe(true);
    expect(isPublicNavActive("/bench", "/bench")).toBe(true);
    expect(isPublicNavActive("/login", "/login")).toBe(true);
    expect(isPublicNavActive("/docs", "/app")).toBe(false);
    expect(isPublicNavActive("/demo", "/app")).toBe(false);
    expect(isPublicNavActive("/docs", null)).toBe(false);
  });

  it("renders the public nav as accessible wrapping chips using next/link", () => {
    const nav = read("apps/web/components/public-nav.tsx");
    expect(nav).toContain('"use client"');
    expect(nav).toContain('from "next/link"');
    expect(nav).toContain("usePathname");
    expect(nav).toContain('aria-label="Public"');
    expect(nav).toContain("aria-current");
    expect(nav).toContain("buttonVariants");
    expect(nav).toContain("flex-wrap");
    expect(nav).toContain("min-w-0");
    expect(nav).toContain("focus-visible:ring-2");
    expect(nav).toContain("PUBLIC_NAV_ITEMS");
  });

  it("ships a public shell without auth chrome", () => {
    const shell = read("apps/web/components/public-shell.tsx");
    expect(shell).toContain('from "next/link"');
    expect(shell).toContain("PublicNav");
    expect(shell).toContain("Skip to main content");
    expect(shell).toContain("<header");
    expect(shell).toContain("<main");
    expect(shell).toContain('id="main-content"');
    expect(shell).toContain("max-w-[1440px]");
    expect(shell).toContain("flex-wrap");
    expect(shell).toContain("min-w-0");
    expect(shell).toContain('href="/"');
    expect(shell).not.toMatch(
      /\b(AppShell|AuthGate|AuthProvider|TenantContext|ShellNav)\b/,
    );
    expect(shell).not.toContain("@/features/");
  });

  it("presents Kintsugi Cloud positioning and explicit public links with approved primitives", () => {
    const landing = read(`${FEATURE_DIR}/landing-page.tsx`);
    expect(landing).toContain("Kintsugi Cloud");
    expect(landing).toContain("PublicShell");
    expect(landing).toContain('href="/demo"');
    expect(landing).toContain('href="/bench"');
    expect(landing).toContain('href="/docs"');
    expect(landing).toContain('href="/login"');
    expect(landing).toContain('from "@/components/ui/card"');
    expect(landing).toContain('from "@/components/ui/button"');
    expect(landing).toContain('from "@/components/ui/alert"');
    expect(landing).toContain('from "@/components/ui/badge"');
    expect(landing).toContain("min-w-0");
    expect(landing).toContain("flex-wrap");
    expect(landing).toContain("WorkflowBench v0");
    expect(landing).toContain("Open WorkflowBench v0");
    expect(landing).not.toContain("coming soon");
    expect(landing).not.toContain("benchmark route");
    expect(landing).not.toContain("Open benchmark");
    expect(landing).not.toMatch(
      /\b(AppShell|AuthGate|AuthProvider|TenantContext)\b/,
    );
    expect(landing).not.toMatch(/\b(fetch|useState|useEffect|usePathname)\b/);
    expect(landing).not.toContain("/api/");
    expect(landing).not.toMatch(/process\.env/);
  });
});

describe("public landing static hosting", () => {
  it("serves / without a session while /app still redirects to /login", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kintsugi-landing-export-"));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, "index.html"),
      "<!DOCTYPE html><html><body>Public landing fixture Kintsugi Cloud</body></html>",
    );
    mkdirSync(join(dir, "app"), { recursive: true });
    writeFileSync(
      join(dir, "app", "index.html"),
      "<!DOCTYPE html><html><body>Authenticated shell fixture</body></html>",
    );
    const port = await freePort();
    const child = spawn(
      process.execPath,
      ["apps/web/scripts/serve-export.mjs"],
      {
        env: {
          ...process.env,
          PORT: String(port),
          KINTSUGI_WEB_EXPORT_DIR: dir,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    children.push(child);
    await waitForListen(child, "listening");

    const landing = await fetch(`http://127.0.0.1:${port}/`, {
      redirect: "manual",
    });
    expect(landing.status).toBe(200);
    expect(landing.headers.get("content-type")).toContain("text/html");
    expect(landing.headers.get("location")).toBeNull();
    expect(await landing.text()).toContain("Public landing fixture");

    const app = await fetch(`http://127.0.0.1:${port}/app`, {
      redirect: "manual",
    });
    expect(app.status).toBe(302);
    expect(app.headers.get("location")).toBe("/login");
  });

  it("keeps the built / export linked to /demo, /bench, /docs, and /login without auth gates", () => {
    const built = "apps/web/out/index.html";
    if (existsSync(built)) {
      const html = read(built);
      expect(html).toContain("Kintsugi Cloud");
      expect(html).toMatch(/href="\/demo\/?"/);
      expect(html).toMatch(/href="\/bench\/?"/);
      expect(html).toMatch(/href="\/docs\/?"/);
      expect(html).toMatch(/href="\/login\/?"/);
      expect(html).not.toContain("AuthGate");
    }
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #110");
    expect(ledger).toMatch(/issue #110[\s\S]*no new\s+installs/);
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/web/features/marketing/");
    expect(agents).toContain("public-shell.tsx");
    const readme = read("README.md");
    expect(readme).toContain("/docs");
    expect(readme).toContain("/bench");
  });
});
