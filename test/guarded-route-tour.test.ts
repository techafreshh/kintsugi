/**
 * Guarded-route visual tour contract (issue #377): every authenticated
 * `(app)` screen in the shared tour manifest still redirects anonymous
 * visits to `/login`, while the read-only preview cookie serves that route's
 * own HTML (never the login page) on both static hosts. Also proves the
 * manifest covers every `(app)` page route so the tour cannot silently skip
 * a screen.
 */
import { spawn, type ChildProcess } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEMO_PREVIEW_COOKIE_NAME,
  DEMO_PREVIEW_COOKIE_VALUE,
  GUARDED_ROUTE_TOUR,
  SESSION_HINT_COOKIE_NAME,
  isAuthenticatedPagePath,
} from "@kintsugi/shared";
import { createApp } from "../src/receiver/app.js";
import { loadSettings } from "../src/config/settings.js";
import { openStore, type Store } from "../src/store/store.js";
import { freePort } from "./support/spawned-runtime.js";

const openStores: Store[] = [];
const tempDirs: string[] = [];
const children: ChildProcess[] = [];

const GUARDED_MARKER_PREFIX = "GUARDED_ROUTE_MARKER";
const LOGIN_MARKER = "LOGIN_PAGE_MARKER";

afterEach(() => {
  while (openStores.length > 0) openStores.pop()?.close();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
  while (children.length > 0) children.pop()?.kill("SIGKILL");
});

function markerFor(path: string): string {
  return `${GUARDED_MARKER_PREFIX}[${path}]`;
}

function writePage(root: string, path: string, marker: string): void {
  const segments = path.split("/").filter((segment) => segment !== "");
  const directory = join(root, ...segments);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, "index.html"),
    `<!DOCTYPE html><html><body><main>${marker}</main></body></html>`,
  );
}

/** Temp static export with one uniquely marked page for each guarded route. */
function makeExportFixture(): string {
  const root = mkdtempSync(join(tmpdir(), "kintsugi-guarded-tour-"));
  tempDirs.push(root);
  writePage(root, "/", "PUBLIC_ENTRY_MARKER");
  writePage(root, "/login", LOGIN_MARKER);
  for (const entry of GUARDED_ROUTE_TOUR) {
    writePage(root, entry.path, markerFor(entry.path));
  }
  writeFileSync(join(root, "healthz"), '{"ok":true}');
  return root;
}

function readFixturePage(root: string, path: string): string {
  const segments = path.split("/").filter((segment) => segment !== "");
  return readFileSync(join(root, ...segments, "index.html"), "utf8");
}

function collectPageRoutes(directory: string, prefix = ""): string[] {
  const routes: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      routes.push(...collectPageRoutes(join(directory, entry.name), relative));
    } else if (entry.isFile() && entry.name === "page.tsx") {
      const segments = relative
        .slice(0, -"/page.tsx".length)
        .split("/")
        .filter((segment) => segment !== "")
        .map((segment) =>
          segment.startsWith("[") && segment.endsWith("]") ? "unknown" : segment,
        );
      routes.push(segments.length === 0 ? "/" : `/${segments.join("/")}`);
    }
  }
  return routes;
}

function makeReceiverApp(webRoots: string[]): Hono {
  const settings = loadSettings({ ...process.env });
  const store = openStore(":memory:");
  openStores.push(store);
  return createApp({ store, settings, webRoots });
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

type RouteRequester = (
  path: string,
  init?: RequestInit,
) => Promise<Response>;

async function expectGuardAndPreviewContract(
  requester: RouteRequester,
): Promise<void> {
  for (const entry of GUARDED_ROUTE_TOUR) {
    const anonymous = await requester(entry.path);
    expect(anonymous.status, entry.path).toBe(302);
    expect(anonymous.headers.get("location"), entry.path).toBe("/login");
    expect(anonymous.headers.get("cache-control"), entry.path).toBe("no-store");

    const preview = await requester(entry.path, {
      headers: {
        cookie: `${DEMO_PREVIEW_COOKIE_NAME}=${DEMO_PREVIEW_COOKIE_VALUE}`,
      },
    });
    expect(preview.status, entry.path).toBe(200);
    expect(preview.headers.get("content-type") ?? "", entry.path).toContain(
      "text/html",
    );
    expect(preview.headers.get("set-cookie") ?? "", entry.path).toContain(
      `${SESSION_HINT_COOKIE_NAME}=1`,
    );
    const html = await preview.text();
    expect(html, entry.path).toContain(markerFor(entry.path));
    expect(html, entry.path).not.toContain(LOGIN_MARKER);

    const withHint = await requester(entry.path, {
      headers: {
        cookie: `${DEMO_PREVIEW_COOKIE_NAME}=${DEMO_PREVIEW_COOKIE_VALUE}; ${SESSION_HINT_COOKIE_NAME}=1`,
      },
    });
    expect(withHint.status, entry.path).toBe(200);
    expect(withHint.headers.get("set-cookie"), entry.path).toBeNull();
    expect(await withHint.text(), entry.path).toContain(markerFor(entry.path));
  }
}

describe("guarded-route tour manifest", () => {
  it("lists unique authenticated paths with display labels", () => {
    expect(GUARDED_ROUTE_TOUR.length).toBeGreaterThan(0);
    const paths = GUARDED_ROUTE_TOUR.map((entry) => entry.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const entry of GUARDED_ROUTE_TOUR) {
      expect(isAuthenticatedPagePath(entry.path), entry.path).toBe(true);
      expect(entry.label.trim(), entry.path).not.toBe("");
    }
  });

  it("covers every (app) page route, mapping dynamic segments to unknown", () => {
    const routes = collectPageRoutes(join(process.cwd(), "apps/web/app/(app)"));
    expect(routes.length).toBeGreaterThan(0);
    expect([...routes].sort()).toEqual(
      GUARDED_ROUTE_TOUR.map((entry) => entry.path).sort(),
    );
  });

  it("gives every guarded route a marker distinct from the login page", () => {
    const fixture = makeExportFixture();
    const loginHtml = readFixturePage(fixture, "/login");
    const seen = new Set<string>([loginHtml]);
    for (const entry of GUARDED_ROUTE_TOUR) {
      const html = readFixturePage(fixture, entry.path);
      expect(html, entry.path).not.toBe(loginHtml);
      expect(html, entry.path).not.toContain(LOGIN_MARKER);
      expect(html, entry.path).toContain(markerFor(entry.path));
      expect(seen.has(html), entry.path).toBe(false);
      seen.add(html);
    }
  });
});

describe("guarded-route static hosts", () => {
  it("receiver redirects anonymously and serves each route with preview", async () => {
    const app = makeReceiverApp([makeExportFixture()]);
    await expectGuardAndPreviewContract((path, init) =>
      Promise.resolve(app.request(path, init)),
    );
  });

  it("standalone export server redirects anonymously and serves each route with preview", async () => {
    const fixture = makeExportFixture();
    const port = await freePort();
    const child = spawn(
      process.execPath,
      ["apps/web/scripts/serve-export.mjs"],
      {
        env: {
          ...process.env,
          PORT: String(port),
          KINTSUGI_WEB_EXPORT_DIR: fixture,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    children.push(child);
    await waitForListen(child, "listening");
    const base = `http://127.0.0.1:${port}`;
    await expectGuardAndPreviewContract((path, init) =>
      fetch(`${base}${path}`, { redirect: "manual", ...init }),
    );
  });
});
