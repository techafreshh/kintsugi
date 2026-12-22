import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
  htmlContentSecurityPolicy,
  isAuthenticatedPagePath,
  resolveFailureDetailShell,
} from "@kintsugi/shared";
import { createApp } from "../src/receiver/app.js";
import { loadSettings } from "../src/config/settings.js";
import { openStore, type Store } from "../src/store/store.js";

/**
 * Static-route shell resolution and both static hosts' fallback behavior for
 * arbitrary `/app/failures/<id>` paths (issue #105).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function tokenFor(content: string): string {
  return `'sha256-${createHash("sha256").update(content).digest("base64")}'`;
}

const openStores: Store[] = [];
const tempDirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(() => {
  while (openStores.length > 0) openStores.pop()?.close();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
  while (children.length > 0) children.pop()?.kill("SIGKILL");
});

const FAILURE_ID = "f47ac10b-58cc-4372-a567-0e02b2c3d479";

function makeReceiverApp(webRoots: string[]): Hono {
  const settings = loadSettings({ ...process.env });
  const store = openStore(":memory:");
  openStores.push(store);
  return createApp({ store, settings, webRoots });
}

const SHELL_SCRIPT = 'window.__detailShell="ok";';
const SHELL_HTML =
  `<!DOCTYPE html><html><head><script>${SHELL_SCRIPT}</script></head>` +
  "<body>Failure detail shell Loading…</body></html>";
const SHELL_RSC = '1:{"shell":"failure-detail"}';
const SHELL_TREE_RSC = '4:[["children",{"s":{"n":"id","t":"d","k":"unknown"}}]]';
const SHELL_PAGE_META = "__next.!KGFwcCk.app.failures.$d$id.__PAGE__.txt";
const SHELL_PAGE_RSC = '1:{"shell":"failure-detail-page"}';
const LIST_TREE_RSC = '0:{"b":"list-tree"}';

function makeDetailExportFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-detail-web-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "index.html"),
    "<!DOCTYPE html><html><body>Repair operator console</body></html>",
  );
  const detailDir = join(dir, "app", "failures", "unknown");
  mkdirSync(detailDir, { recursive: true });
  writeFileSync(join(detailDir, "index.html"), SHELL_HTML);
  writeFileSync(join(detailDir, "index.txt"), SHELL_RSC);
  writeFileSync(join(detailDir, "__next._tree.txt"), SHELL_TREE_RSC);
  writeFileSync(join(detailDir, SHELL_PAGE_META), SHELL_PAGE_RSC);
  writeFileSync(
    join(dir, "app", "failures", "__next._tree.txt"),
    LIST_TREE_RSC,
  );
  return dir;
}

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

describe("isAuthenticatedPagePath", () => {
  it("matches authenticated app prefixes exact, trailing-slash, and nested only", () => {
    for (const pathname of [
      "/app",
      "/app/",
      "/app/failures",
      "/app/failures/abc-123",
      "/failures",
      "/failures/",
      "/failures/abc",
      "/instances",
      "/instances/",
      "/instances/new",
      "/audit",
      "/reports",
      "/reports/weekly",
      "/settings",
      "/settings/",
    ]) {
      expect(isAuthenticatedPagePath(pathname), pathname).toBe(true);
    }
    for (const pathname of [
      "",
      "/",
      "/login",
      "/signup",
      "/register",
      "/docs",
      "/demo",
      "/bench",
      "/dashboard",
      "/healthz",
      "/api/instances",
      "/hooks/token",
      "/appx",
      "/failuresx",
      "/instancesx",
      "/audit-log",
      "/reports-old",
      "/settings2",
    ]) {
      expect(isAuthenticatedPagePath(pathname), pathname).toBe(false);
    }
  });

  it("is imported by both static hosts", () => {
    for (const file of [
      "src/receiver/web-shell.ts",
      "apps/web/scripts/serve-export.mjs",
    ]) {
      const source = read(file);
      expect(source, file).toContain("isAuthenticatedPagePath");
      expect(source, file).not.toContain("isAppPath");
    }
  });

  it("documents both static hosts guarding all authenticated (app) prefixes in AGENTS.md", () => {
    const lines = read("AGENTS.md").split("\n");
    const sharedRow = lines.find((line) => line.startsWith("| `packages/shared/` |"));
    const exportHostRow = lines.find((line) => line.includes("`apps/web/scripts/`"));
    const receiverHostRow = lines.find((line) =>
      line.startsWith("| `src/receiver/web-shell.ts` |"),
    );
    expect(sharedRow, "packages/shared row").toBeDefined();
    expect(exportHostRow, "export host row").toBeDefined();
    expect(receiverHostRow, "receiver host row").toBeDefined();
    const rows = {
      "packages/shared row": sharedRow as string,
      "export host row": exportHostRow as string,
      "receiver host row": receiverHostRow as string,
    };
    for (const [label, row] of Object.entries(rows)) {
      expect(row, label).toContain("isAuthenticatedPagePath");
      expect(row, label).toContain("packages/shared/src/static-routes.ts");
      expect(row, label).toContain("all authenticated `(app)` prefixes");
      for (const prefix of [
        "/app",
        "/failures",
        "/instances",
        "/audit",
        "/reports",
        "/settings",
      ]) {
        expect(row, label).toContain(`\`${prefix}\``);
      }
    }
    for (const [label, row] of [
      ["export host row", exportHostRow as string],
      ["receiver host row", receiverHostRow as string],
    ] as const) {
      expect(row, label).not.toContain("guards `/app`");
    }
  });
});

describe("resolveFailureDetailShell", () => {
  it("resolves single-segment detail paths, html files, and RSC payloads", () => {
    for (const pathname of [
      "/app/failures/abc-123",
      "/app/failures/abc-123/",
      "/app/failures/abc-123/index.html",
      "/app/failures/unknown",
    ]) {
      expect(resolveFailureDetailShell(pathname)).toEqual({
        kind: "html",
        shellPath: "app/failures/unknown/index.html",
      });
    }
    for (const pathname of [
      "/app/failures/abc-123/index.txt",
      "/app/failures/unknown/index.txt",
      "/app/failures/abc-123.txt",
      "/app/failures/unknown.txt",
    ]) {
      expect(resolveFailureDetailShell(pathname)).toEqual({
        kind: "rsc",
        shellPath: "app/failures/unknown/index.txt",
      });
    }
    expect(
      resolveFailureDetailShell(`/app/failures/${FAILURE_ID}/__next._tree.txt`),
    ).toEqual({
      kind: "rsc",
      shellPath: "app/failures/unknown/__next._tree.txt",
    });
    expect(
      resolveFailureDetailShell(
        `/app/failures/${FAILURE_ID}/${SHELL_PAGE_META}`,
      ),
    ).toEqual({
      kind: "rsc",
      shellPath: `app/failures/unknown/${SHELL_PAGE_META}`,
    });
  });

  it("rejects list paths, extra segments, index files, traversal, and other routes", () => {
    for (const pathname of [
      "",
      "/",
      "/app",
      "/app/failures",
      "/app/failures/",
      "/app/failures/abc/extra",
      "/app/failures/abc/extra/index.html",
      "/app/failures/abc/index.html/",
      "/app/failures//",
      "/app/failures/index.html",
      "/app/failures/index.txt",
      "/app/failures/__next._tree.txt",
      "/app/failures/__next.!KGFwcCk.app.failures.__PAGE__.txt",
      "/app/failures/abc/__notnext.txt",
      "/app/failures/abc/__next.foo.html",
      "/app/failures/abc/__next.evil/html.txt",
      "/app/failures/..",
      "/app/failures/../secret",
      "/app/failures/%2e%2e",
      "/app/failures/%2e%2e%2fsecret",
      "/app/failures/a%2fb",
      "/app/failures/a%5cb",
      "/failures/abc",
      "/app/approvals",
    ]) {
      expect(resolveFailureDetailShell(pathname), pathname).toBeNull();
    }
  });

  it("keeps static-route rules in shared, host-free code", () => {
    const shared = read("packages/shared/src/static-routes.ts");
    expect(shared).not.toMatch(/from ["']node:/);
    expect(shared).not.toMatch(/from ["'](hono|next|react|@base-ui)/);
    expect(read("packages/shared/src/index.ts")).toContain(
      'export * from "./static-routes.js";',
    );
    expect(read("apps/web/scripts/serve-export.mjs")).toContain(
      "resolveFailureDetailShell",
    );
    expect(read("src/receiver/web-shell.ts")).toContain(
      "resolveFailureDetailShell",
    );
  });
});

describe("static host fallback for /app/failures/<id>", () => {
  it("receiver serves the detail shell with CSP and keeps guards/non-detail 404s", async () => {
    const fixture = makeDetailExportFixture();
    const app = makeReceiverApp([fixture]);
    const expectedCsp = htmlContentSecurityPolicy({
      scriptHashes: [tokenFor(SHELL_SCRIPT)],
      styleHashes: [],
    });

    const detail = await app.request(`/app/failures/${FAILURE_ID}`, {
      headers: { cookie: "kintsugi_session=test-token" },
    });
    expect(detail.status).toBe(200);
    expect(detail.headers.get("content-type")).toContain("text/html");
    expect(detail.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      expectedCsp,
    );
    expect(detail.headers.get("set-cookie")).toContain(
      "kintsugi_session_hint=1",
    );
    expect(await detail.text()).toBe(SHELL_HTML);

    const trailing = await app.request(`/app/failures/${FAILURE_ID}/`, {
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(trailing.status).toBe(200);
    expect(await trailing.text()).toBe(SHELL_HTML);

    const htmlFile = await app.request(
      `/app/failures/${FAILURE_ID}/index.html`,
      { headers: { cookie: "kintsugi_session_hint=1" } },
    );
    expect(htmlFile.status).toBe(200);
    expect(await htmlFile.text()).toBe(SHELL_HTML);

    const rsc = await app.request(`/app/failures/${FAILURE_ID}/index.txt`, {
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(rsc.status).toBe(200);
    expect(rsc.headers.get("content-type")).toContain("text/plain");
    expect(rsc.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(await rsc.text()).toBe(SHELL_RSC);

    const dotTxt = await app.request(`/app/failures/${FAILURE_ID}.txt`, {
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(dotTxt.status).toBe(200);
    expect(dotTxt.headers.get("content-type")).toContain("text/plain");
    expect(dotTxt.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(await dotTxt.text()).toBe(SHELL_RSC);

    const tree = await app.request(
      `/app/failures/${FAILURE_ID}/__next._tree.txt`,
      { headers: { cookie: "kintsugi_session_hint=1" } },
    );
    expect(tree.status).toBe(200);
    expect(tree.headers.get("content-type")).toContain("text/plain");
    expect(await tree.text()).toBe(SHELL_TREE_RSC);

    const pagePayload = await app.request(
      `/app/failures/${FAILURE_ID}/${SHELL_PAGE_META}`,
      { headers: { cookie: "kintsugi_session_hint=1" } },
    );
    expect(pagePayload.status).toBe(200);
    expect(pagePayload.headers.get("content-type")).toContain("text/plain");
    expect(await pagePayload.text()).toBe(SHELL_PAGE_RSC);

    const listTree = await app.request("/app/failures/__next._tree.txt", {
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(listTree.status).toBe(200);
    expect(await listTree.text()).toBe(LIST_TREE_RSC);

    const head = await app.request(`/app/failures/${FAILURE_ID}`, {
      method: "HEAD",
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toContain("text/html");
    expect(head.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(expectedCsp);
    expect(await head.text()).toBe("");

    const anonymous = await app.request(`/app/failures/${FAILURE_ID}`);
    expect(anonymous.status).toBe(302);
    expect(anonymous.headers.get("location")).toBe("/login");

    const deeper = await app.request(`/app/failures/${FAILURE_ID}/extra`, {
      headers: { cookie: "kintsugi_session_hint=1" },
    });
    expect(deeper.status).toBe(404);
    expect(deeper.headers.get("content-type")).toContain("application/json");
  });

  it("standalone export server serves the same shell and RSC payload over loopback", async () => {
    const fixture = makeDetailExportFixture();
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

    const expectedCsp = htmlContentSecurityPolicy({
      scriptHashes: [tokenFor(SHELL_SCRIPT)],
      styleHashes: [],
    });
    const cookie = { cookie: "kintsugi_session=test-token" };

    const detail = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}`,
      { headers: cookie },
    );
    expect(detail.status).toBe(200);
    expect(detail.headers.get("content-type")).toContain("text/html");
    expect(detail.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      expectedCsp,
    );
    expect(await detail.text()).toBe(SHELL_HTML);

    const trailing = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/`,
      { headers: cookie },
    );
    expect(trailing.status).toBe(200);
    expect(await trailing.text()).toBe(SHELL_HTML);

    const htmlFile = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/index.html`,
      { headers: cookie },
    );
    expect(htmlFile.status).toBe(200);
    expect(await htmlFile.text()).toBe(SHELL_HTML);

    const rsc = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/index.txt`,
      { headers: cookie },
    );
    expect(rsc.status).toBe(200);
    expect(rsc.headers.get("content-type")).toContain("text/plain");
    expect(rsc.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
    expect(await rsc.text()).toBe(SHELL_RSC);

    const dotTxt = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}.txt`,
      { headers: cookie },
    );
    expect(dotTxt.status).toBe(200);
    expect(dotTxt.headers.get("content-type")).toContain("text/plain");
    expect(await dotTxt.text()).toBe(SHELL_RSC);

    const tree = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/__next._tree.txt`,
      { headers: cookie },
    );
    expect(tree.status).toBe(200);
    expect(tree.headers.get("content-type")).toContain("text/plain");
    expect(await tree.text()).toBe(SHELL_TREE_RSC);

    const pagePayload = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/${SHELL_PAGE_META}`,
      { headers: cookie },
    );
    expect(pagePayload.status).toBe(200);
    expect(pagePayload.headers.get("content-type")).toContain("text/plain");
    expect(await pagePayload.text()).toBe(SHELL_PAGE_RSC);

    const listTree = await fetch(
      `http://127.0.0.1:${port}/app/failures/__next._tree.txt`,
      { headers: cookie },
    );
    expect(listTree.status).toBe(200);
    expect(await listTree.text()).toBe(LIST_TREE_RSC);

    const anonymous = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}`,
      { redirect: "manual" },
    );
    expect(anonymous.status).toBe(302);
    expect(anonymous.headers.get("location")).toBe("/login");

    const deeper = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}/extra`,
      { headers: cookie },
    );
    expect(deeper.status).toBe(404);

    const missing = await fetch(`http://127.0.0.1:${port}/missing`);
    expect(missing.status).toBe(404);

    const rejected = await fetch(
      `http://127.0.0.1:${port}/app/failures/${FAILURE_ID}`,
      { method: "POST", headers: cookie },
    );
    expect(rejected.status).toBe(405);
  });
});
