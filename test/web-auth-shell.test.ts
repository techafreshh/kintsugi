import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { freePort } from "./support/spawned-runtime.js";
import {
  DEMO_PREVIEW_COOKIE_NAME,
  DEMO_PREVIEW_COOKIE_VALUE,
  SESSION_COOKIE_NAME,
  SESSION_HINT_COOKIE_NAME,
  demoPreviewClearSetCookie,
  demoPreviewSetCookie,
  hasDemoPreviewCookie,
  hasSessionCookie,
  hasSessionHintCookie,
  sessionHintClearSetCookie,
  sessionHintSetCookie,
} from "@kintsugi/shared";
import { createApp } from "../src/receiver/app.js";
import { loadSettings } from "../src/config/settings.js";
import { openStore, type Store } from "../src/store/store.js";
import { fetchMe, postLogin, postLogout } from "../apps/web/features/auth/client.js";
import { NAV_ITEMS, isActiveNavPath } from "../apps/web/features/shell/nav.js";

/**
 * Contract + behavior tests for issue #103: static-export auth shell,
 * session/hint cookie redirects on `/app`, auth client mapping, and the
 * thin route/feature architecture.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const openStores: Store[] = [];
const tempDirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(() => {
  while (openStores.length > 0) openStores.pop()?.close();
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  while (children.length > 0) children.pop()?.kill("SIGKILL");
});

/** Fresh receiver app with a static export fixture. */
function makeApp(webRoots: string[]): Hono {
  const settings = loadSettings({ ...process.env });
  const store = openStore(":memory:");
  openStores.push(store);
  return createApp({ store, settings, webRoots });
}

function makeExportFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-auth-web-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "index.html"),
    "<!DOCTYPE html><html><body>Repair operator console Overview Failures Instances Audit Reports Settings</body></html>",
  );
  mkdirSync(join(dir, "app"), { recursive: true });
  writeFileSync(
    join(dir, "app", "index.html"),
    "<!DOCTYPE html><html><body>Authenticated Overview Failures Instances Audit Reports Settings</body></html>",
  );
  mkdirSync(join(dir, "login"), { recursive: true });
  writeFileSync(
    join(dir, "login", "index.html"),
    "<!DOCTYPE html><html><body>Sign in LoginPage</body></html>",
  );
  mkdirSync(join(dir, "failures"), { recursive: true });
  writeFileSync(
    join(dir, "failures", "index.html"),
    "<!DOCTYPE html><html><body>Open failure queue</body></html>",
  );
  mkdirSync(join(dir, "instances"), { recursive: true });
  writeFileSync(
    join(dir, "instances", "index.html"),
    "<!DOCTYPE html><html><body>Instances onboarding wizard</body></html>",
  );
  mkdirSync(join(dir, "demo"), { recursive: true });
  writeFileSync(
    join(dir, "demo", "index.html"),
    "<!DOCTYPE html><html><body>Public demo Demo data</body></html>",
  );
  mkdirSync(join(dir, "bench"), { recursive: true });
  writeFileSync(
    join(dir, "bench", "index.html"),
    "<!DOCTYPE html><html><body>WorkflowBench leaderboard</body></html>",
  );
  const detailDir = join(dir, "app", "failures", "unknown");
  mkdirSync(detailDir, { recursive: true });
  writeFileSync(
    join(detailDir, "index.html"),
    "<!DOCTYPE html><html><body>Authenticated failure detail shell</body></html>",
  );
  writeFileSync(join(dir, "healthz"), '{"ok":true}');
  return dir;
}

function waitForListen(child: ChildProcess, needle: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for "${needle}"`)), 5000);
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

const AUTH = {
  tenant_id: "11111111-1111-4111-8111-111111111111",
  user_id: "22222222-2222-4222-8222-222222222222",
  role: "owner",
};

describe("shared session cookie contract", () => {
  it("detects non-empty session and hint cookies independently", () => {
    expect(hasSessionCookie(null)).toBe(false);
    expect(hasSessionCookie("")).toBe(false);
    expect(hasSessionCookie("theme=dark")).toBe(false);
    expect(hasSessionCookie(`${SESSION_COOKIE_NAME}=`)).toBe(false);
    expect(hasSessionCookie(`theme=dark; ${SESSION_COOKIE_NAME}=abc123`)).toBe(true);
    expect(hasSessionCookie(`other_${SESSION_COOKIE_NAME}=abc123`)).toBe(false);
    expect(hasSessionHintCookie(`theme=dark; ${SESSION_HINT_COOKIE_NAME}=1`)).toBe(true);
    expect(hasSessionHintCookie(`${SESSION_COOKIE_NAME}=abc123`)).toBe(false);
  });

  it("formats the readable hint cookie with and without Secure", () => {
    const plain = sessionHintSetCookie();
    expect(plain).toContain(`${SESSION_HINT_COOKIE_NAME}=1`);
    expect(plain).toContain("Path=/");
    expect(plain).toContain("SameSite=Lax");
    expect(plain).toContain("Max-Age=604800");
    expect(plain).not.toContain("HttpOnly");
    expect(plain).not.toContain("Secure");
    expect(sessionHintSetCookie(true)).toContain("Secure");
  });

  it("formats the hint cookie clear header with and without Secure", () => {
    const plain = sessionHintClearSetCookie();
    expect(plain).toContain(`${SESSION_HINT_COOKIE_NAME}=;`);
    expect(plain).toContain("Path=/");
    expect(plain).toContain("SameSite=Lax");
    expect(plain).toContain("Max-Age=0");
    expect(plain).not.toContain("HttpOnly");
    expect(plain).not.toContain("Secure");
    expect(sessionHintClearSetCookie(true)).toContain("Secure");
  });

  it("detects and formats the HttpOnly demo preview cookie", () => {
    expect(hasDemoPreviewCookie(`theme=dark; ${DEMO_PREVIEW_COOKIE_NAME}=1`)).toBe(true);
    expect(hasDemoPreviewCookie(`${DEMO_PREVIEW_COOKIE_NAME}=`)).toBe(false);
    expect(hasDemoPreviewCookie(SESSION_HINT_COOKIE_NAME)).toBe(false);

    const plain = demoPreviewSetCookie();
    expect(plain).toContain(`${DEMO_PREVIEW_COOKIE_NAME}=${DEMO_PREVIEW_COOKIE_VALUE}`);
    expect(plain).toContain("HttpOnly");
    expect(plain).toContain("Path=/");
    expect(plain).toContain("SameSite=Lax");
    expect(plain).toContain("Max-Age=604800");
    expect(plain).not.toContain("Secure");
    expect(demoPreviewSetCookie(true)).toContain("Secure");

    const cleared = demoPreviewClearSetCookie();
    expect(cleared).toContain(`${DEMO_PREVIEW_COOKIE_NAME}=;`);
    expect(cleared).toContain("HttpOnly");
    expect(cleared).toContain("Max-Age=0");
    expect(demoPreviewClearSetCookie(true)).toContain("Secure");
  });

  it("server auth session re-exports the shared cookie name", () => {
    const source = read("apps/server/src/auth/session.ts");
    expect(source).toContain('from "@kintsugi/shared"');
    expect(source).toContain("export { SESSION_COOKIE_NAME }");
  });
});

describe("app shell route architecture", () => {
  const appLayout = read("apps/web/app/(app)/layout.tsx");

  it("(app) layout imports AppShell and auth composition with no route data fetching", () => {
    expect(appLayout).toContain('from "@/components/app-shell"');
    expect(appLayout).toContain('from "@/features/auth"');
    expect(appLayout).toContain("AuthProvider");
    expect(appLayout).toContain("TenantContext");
    expect(appLayout).toContain("AuthGate");
    expect(appLayout).toContain("context={<TenantContext />}");
    expect(appLayout).not.toMatch(/\b(fetch|useEffect|useState)\b/);
    expect(appLayout).not.toContain("/api/");
    expect(appLayout.split("\n").length).toBeLessThanOrEqual(40);
  });

  it("root layout is html/body chrome only and login lives outside the shell", () => {
    const rootLayout = read("apps/web/app/layout.tsx");
    expect(rootLayout).not.toContain("AppShell");
    expect(rootLayout).toContain('import "./globals.css"');
    expect(rootLayout).toContain("applicationName: \"kintsugi\"");
    expect(read("apps/web/app/login/page.tsx")).toContain("LoginPage");
    expect(read("apps/web/app/(app)/app/page.tsx")).toContain("OverviewPage");
  });

  it("ships the auth feature modules and required states", () => {
    for (const file of [
      "types.ts",
      "client.ts",
      "session-hint.ts",
      "auth-context.tsx",
      "auth-gate.tsx",
      "tenant-context.tsx",
      "login-page.tsx",
      "index.ts",
    ]) {
      expect(existsSync(`apps/web/features/auth/${file}`), file).toBe(true);
    }
    const login = read("apps/web/features/auth/login-page.tsx");
    expect(login).toContain("postLogin");
    expect(login).toContain("setSessionHint");
    expect(login).toContain('router.replace("/app")');
    expect(login).toContain("AuthLogin");
    expect(read("apps/web/components/techa/reui/auth-login.tsx")).toContain("Signing in…");

    const gate = read("apps/web/features/auth/auth-gate.tsx");
    expect(gate).toContain("Session expired");
    expect(gate).toContain("Skeleton");
    expect(gate).toContain("Loading…");
    expect(gate).toContain("Callout");
    expect(gate).toContain("Retry");

    const tenant = read("apps/web/features/auth/tenant-context.tsx");
    expect(tenant).toContain("auth.tenant_id");
    expect(tenant).toContain("auth.user_id");
    expect(tenant).toContain("auth.role");
    expect(tenant).toContain("Verified");
    expect(tenant).toContain('variant="success-light"');

    const provider = read("apps/web/features/auth/auth-context.tsx");
    expect(provider).toContain("fetchMe");
    expect(provider).toContain("hasBrowserSession");
  });

  it("nav keeps six labels in order and maps /app to Overview active", () => {
    expect(NAV_ITEMS.map((item) => item.label)).toEqual([
      "Overview",
      "Failures",
      "Instances",
      "Audit",
      "Reports",
      "Settings",
    ]);
    expect(NAV_ITEMS[0]?.href).toBe("/app");
    expect(isActiveNavPath("/app", "/app")).toBe(true);
    expect(isActiveNavPath("/app", "/app/")).toBe(true);
    expect(isActiveNavPath("/app", "/")).toBe(false);
    expect(isActiveNavPath("/app", "/failures")).toBe(false);
    expect(isActiveNavPath("/failures", "/failures/")).toBe(true);
    expect(isActiveNavPath("/audit", "/audit")).toBe(true);
  });

  it("vendors the ReUI input primitive and records it in the ledger", () => {
    const kit = read("apps/web/components/techa/reui/kit.tsx");
    expect(kit).toContain("Input");
    expect(kit).toContain("@/lib/utils");
    expect(existsSync("apps/web/components/techa/reui-blocks/shared/ui/input.js")).toBe(true);
    expect(read("docs/UI_LIBRARY.md")).toContain("`Input`");
  });
});

describe("receiver /app session guard", () => {
  it("redirects /app to /login without a session or hint cookie", async () => {
    const app = makeApp([makeExportFixture()]);
    for (const path of ["/app", "/app/", "/app?tab=inbox"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location")).toBe("/login");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    const head = await app.request("/app", { method: "HEAD" });
    expect(head.status).toBe(302);
    expect(head.headers.get("location")).toBe("/login");
  });

  it("serves /app with a session cookie and sets the readable hint cookie", async () => {
    const app = makeApp([makeExportFixture()]);
    const res = await app.request("/app", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=opaque-token` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("Authenticated Overview");
    expect(res.headers.get("set-cookie")).toContain(`${SESSION_HINT_COOKIE_NAME}=1`);
  });

  it("serves /app with an existing hint cookie and keeps public routes open", async () => {
    const app = makeApp([makeExportFixture()]);
    const withHint = await app.request("/app", {
      headers: { cookie: `${SESSION_HINT_COOKIE_NAME}=1` },
    });
    expect(withHint.status).toBe(200);
    expect(withHint.headers.get("set-cookie")).toBeNull();
    expect(await withHint.text()).toContain("Authenticated Overview");

    const root = await app.request("/");
    expect(root.status).toBe(200);
    expect(await root.text()).toContain("Repair operator console");
    const login = await app.request("/login");
    expect(login.status).toBe(200);
    expect(await login.text()).toContain("Sign in");

    const failures = await app.request("/failures");
    expect(failures.status).toBe(302);
    expect(failures.headers.get("location")).toBe("/login");
    expect(failures.headers.get("cache-control")).toBe("no-store");
  });

  it("issues preview and hint cookies on anonymous preview entry HTML GETs only", async () => {
    const app = makeApp([makeExportFixture()]);
    for (const path of ["/", "/demo", "/demo/"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      const cookies = res.headers.getSetCookie();
      expect(cookies, path).toHaveLength(2);
      expect(
        cookies.some((value) =>
          value.startsWith(
            `${DEMO_PREVIEW_COOKIE_NAME}=${DEMO_PREVIEW_COOKIE_VALUE}`,
          ),
        ),
        path,
      ).toBe(true);
      expect(
        cookies.some((value) => value.startsWith(`${SESSION_HINT_COOKIE_NAME}=1`)),
        path,
      ).toBe(true);
      const preview = cookies.find((value) =>
        value.startsWith(DEMO_PREVIEW_COOKIE_NAME),
      );
      expect(preview, path).toContain("HttpOnly");
      expect(preview, path).toContain("Path=/");
      expect(preview, path).toContain("SameSite=Lax");
    }

    for (const cookie of [
      `${DEMO_PREVIEW_COOKIE_NAME}=1`,
      `${SESSION_HINT_COOKIE_NAME}=1`,
      `${SESSION_COOKIE_NAME}=opaque-token`,
    ]) {
      const res = await app.request("/", { headers: { cookie } });
      expect(res.status, cookie).toBe(200);
      expect(res.headers.get("set-cookie"), cookie).toBeNull();
    }

    const bench = await app.request("/bench");
    expect(bench.status).toBe(200);
    expect(bench.headers.get("set-cookie")).toBeNull();
    const login = await app.request("/login");
    expect(login.status).toBe(200);
    expect(login.headers.get("set-cookie")).toBeNull();
    const head = await app.request("/", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("set-cookie")).toBeNull();
  });

  it("serves guarded routes with the preview cookie and adds the hint when missing", async () => {
    const app = makeApp([makeExportFixture()]);
    const cases: Array<[string, string]> = [
      ["/app", "Authenticated Overview"],
      ["/failures", "Open failure queue"],
      ["/app/failures/abc", "Authenticated failure detail shell"],
    ];
    for (const [path, expected] of cases) {
      const res = await app.request(path, {
        headers: { cookie: `${DEMO_PREVIEW_COOKIE_NAME}=1` },
      });
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type") ?? "", path).toContain("text/html");
      expect(res.headers.get("set-cookie") ?? "", path).toContain(
        `${SESSION_HINT_COOKIE_NAME}=1`,
      );
      expect(await res.text(), path).toContain(expected);
    }

    const withHint = await app.request("/app", {
      headers: {
        cookie: `${DEMO_PREVIEW_COOKIE_NAME}=1; ${SESSION_HINT_COOKIE_NAME}=1`,
      },
    });
    expect(withHint.status).toBe(200);
    expect(withHint.headers.get("set-cookie")).toBeNull();
  });

  it("guards every authenticated page prefix and serves /instances with a session cookie", async () => {
    const app = makeApp([makeExportFixture()]);
    for (const path of [
      "/app",
      "/failures",
      "/instances",
      "/instances/",
      "/audit",
      "/reports",
      "/settings",
      "/app/failures/abc",
    ]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location"), path).toBe("/login");
      expect(res.headers.get("cache-control"), path).toBe("no-store");
    }

    const withSession = await app.request("/instances", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=opaque-token` },
    });
    expect(withSession.status).toBe(200);
    expect(withSession.headers.get("content-type")).toContain("text/html");
    expect(withSession.headers.get("set-cookie")).toContain(
      `${SESSION_HINT_COOKIE_NAME}=1`,
    );
    expect(await withSession.text()).toContain("Instances onboarding wizard");

    const withHint = await app.request("/instances", {
      headers: { cookie: `${SESSION_HINT_COOKIE_NAME}=1` },
    });
    expect(withHint.status).toBe(200);
    expect(withHint.headers.get("set-cookie")).toBeNull();
    expect(await withHint.text()).toContain("Instances onboarding wizard");
  });
});

describe("standalone export /app session guard", () => {
  it("redirects, serves, and sets the hint cookie over loopback", async () => {
    const fixture = makeExportFixture();
    const port = await freePort();
    const child = spawn(process.execPath, ["apps/web/scripts/serve-export.mjs"], {
      env: { ...process.env, PORT: String(port), KINTSUGI_WEB_EXPORT_DIR: fixture },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    await waitForListen(child, "listening");

    const noCookie = await fetch(`http://127.0.0.1:${port}/app`, { redirect: "manual" });
    expect(noCookie.status).toBe(302);
    expect(noCookie.headers.get("location")).toBe("/login");
    expect(noCookie.headers.get("cache-control")).toBe("no-store");

    const withSession = await fetch(`http://127.0.0.1:${port}/app`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=opaque-token` },
    });
    expect(withSession.status).toBe(200);
    expect(withSession.headers.get("set-cookie")).toContain(`${SESSION_HINT_COOKIE_NAME}=1`);
    expect(await withSession.text()).toContain("Authenticated Overview");

    const withHint = await fetch(`http://127.0.0.1:${port}/app/`, {
      headers: { cookie: `${SESSION_HINT_COOKIE_NAME}=1` },
    });
    expect(withHint.status).toBe(200);
    expect(await withHint.text()).toContain("Authenticated Overview");

    const instancesDenied = await fetch(
      `http://127.0.0.1:${port}/instances`,
      { redirect: "manual" },
    );
    expect(instancesDenied.status).toBe(302);
    expect(instancesDenied.headers.get("location")).toBe("/login");
    const instancesAllowed = await fetch(
      `http://127.0.0.1:${port}/instances`,
      { headers: { cookie: `${SESSION_COOKIE_NAME}=opaque-token` } },
    );
    expect(instancesAllowed.status).toBe(200);
    expect(instancesAllowed.headers.get("set-cookie")).toContain(
      `${SESSION_HINT_COOKIE_NAME}=1`,
    );
    expect(await instancesAllowed.text()).toContain(
      "Instances onboarding wizard",
    );

    const login = await fetch(`http://127.0.0.1:${port}/login`);
    expect(login.status).toBe(200);
    expect(await login.text()).toContain("Sign in");
  });

  it("issues preview cookies on entry pages and serves guarded routes with preview over loopback", async () => {
    const fixture = makeExportFixture();
    const port = await freePort();
    const child = spawn(process.execPath, ["apps/web/scripts/serve-export.mjs"], {
      env: { ...process.env, PORT: String(port), KINTSUGI_WEB_EXPORT_DIR: fixture },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    await waitForListen(child, "listening");
    const base = `http://127.0.0.1:${port}`;

    for (const path of ["/", "/demo", "/demo/"]) {
      const res = await fetch(`${base}${path}`);
      expect(res.status, path).toBe(200);
      const cookies = res.headers.getSetCookie();
      expect(cookies, path).toHaveLength(2);
      expect(
        cookies.some((value) =>
          value.startsWith(
            `${DEMO_PREVIEW_COOKIE_NAME}=${DEMO_PREVIEW_COOKIE_VALUE}`,
          ),
        ),
        path,
      ).toBe(true);
      expect(
        cookies.some((value) => value.startsWith(`${SESSION_HINT_COOKIE_NAME}=1`)),
        path,
      ).toBe(true);
      const preview = cookies.find((value) =>
        value.startsWith(DEMO_PREVIEW_COOKIE_NAME),
      );
      expect(preview, path).toContain("HttpOnly");
      expect(preview, path).toContain("SameSite=Lax");
    }

    const bench = await fetch(`${base}/bench`);
    expect(bench.status).toBe(200);
    expect(bench.headers.get("set-cookie")).toBeNull();
    const head = await fetch(`${base}/`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("set-cookie")).toBeNull();

    for (const [path, expected] of [
      ["/app", "Authenticated Overview"],
      ["/failures", "Open failure queue"],
      ["/app/failures/abc", "Authenticated failure detail shell"],
    ] as const) {
      const res = await fetch(`${base}${path}`, {
        headers: { cookie: `${DEMO_PREVIEW_COOKIE_NAME}=1` },
      });
      expect(res.status, path).toBe(200);
      expect(res.headers.get("set-cookie") ?? "", path).toContain(
        `${SESSION_HINT_COOKIE_NAME}=1`,
      );
      expect(await res.text(), path).toContain(expected);
    }

    const withHint = await fetch(`${base}/failures`, {
      headers: {
        cookie: `${DEMO_PREVIEW_COOKIE_NAME}=1; ${SESSION_HINT_COOKIE_NAME}=1`,
      },
    });
    expect(withHint.status).toBe(200);
    expect(withHint.headers.get("set-cookie")).toBeNull();
  });
});

describe("auth client transport", () => {
  function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  }

  it("posts trimmed credentials to /api/auth/login and maps 200", async () => {
    const calls: Array<{
      url: string;
      init: (RequestInit & { cache?: string }) | undefined;
    }> = [];
    const fakeFetch = (async (input: unknown, init?: RequestInit): Promise<Response> => {
      calls.push({ url: String(input), init });
      return jsonResponse(AUTH);
    }) as typeof fetch;

    const result = await postLogin(
      { email: "ops@example.test", password: "secret", tenant_slug: " acme " },
      fakeFetch,
    );
    expect(result).toEqual({ ok: true, auth: AUTH });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/auth/login");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.credentials).toBe("same-origin");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      email: "ops@example.test",
      password: "secret",
      tenant_slug: "acme",
    });
  });

  it("omits a blank tenant_slug and maps login failures", async () => {
    const bodies: unknown[] = [];
    const respond = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
      (async (_input: unknown, init?: RequestInit): Promise<Response> => {
        bodies.push(init?.body === undefined ? undefined : JSON.parse(String(init.body)));
        return jsonResponse(body, status, headers);
      }) as typeof fetch;

    const blankSlug = await postLogin(
      { email: "ops@example.test", password: "secret", tenant_slug: "   " },
      respond(200, AUTH),
    );
    expect(blankSlug.ok).toBe(true);
    expect(bodies[0]).toEqual({ email: "ops@example.test", password: "secret" });

    expect(await postLogin({ email: "a@b.test", password: "x" }, respond(401, { error: "invalid_credentials" }))).toMatchObject({
      ok: false,
      error: "invalid_credentials",
    });
    const limited = await postLogin(
      { email: "a@b.test", password: "x" },
      respond(429, { error: "rate_limited" }, { "retry-after": "42" }),
    );
    expect(limited).toMatchObject({ ok: false, error: "rate_limited", retryAfterSeconds: 42 });
    expect(await postLogin({ email: "a@b.test", password: "x" }, respond(400, { error: "invalid_request" }))).toMatchObject({
      ok: false,
      error: "invalid_request",
    });
    expect(await postLogin({ email: "a@b.test", password: "x" }, respond(500, { error: "internal" }))).toMatchObject({
      ok: false,
      error: "server",
    });
    const network = (async (): Promise<Response> => {
      throw new TypeError("offline");
    }) as typeof fetch;
    expect(await postLogin({ email: "a@b.test", password: "x" }, network)).toMatchObject({
      ok: false,
      error: "network",
    });
    expect(await postLogin({ email: "a@b.test", password: "x" }, respond(200, { nope: true }))).toMatchObject({
      ok: false,
      error: "server",
    });
  });

  it("fetches /api/auth/me with same-origin credentials and maps 200/401/error", async () => {
    const calls: Array<{
      url: string;
      init: (RequestInit & { cache?: string }) | undefined;
    }> = [];
    const okFetch = (async (input: unknown, init?: RequestInit): Promise<Response> => {
      calls.push({ url: String(input), init });
      return jsonResponse(AUTH);
    }) as typeof fetch;

    expect(await fetchMe(okFetch)).toEqual({ ok: true, auth: AUTH });
    expect(calls[0]?.url).toBe("/api/auth/me");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.credentials).toBe("same-origin");
    expect(calls[0]?.init?.cache).toBe("no-store");

    const statusFetch = (status: number) =>
      (async (): Promise<Response> => jsonResponse({ error: "unauthorized" }, status)) as typeof fetch;
    expect(await fetchMe(statusFetch(401))).toMatchObject({ ok: false, reason: "expired" });
    expect(await fetchMe(statusFetch(500))).toMatchObject({ ok: false, reason: "error" });
    const network = (async (): Promise<Response> => {
      throw new TypeError("offline");
    }) as typeof fetch;
    expect(await fetchMe(network)).toMatchObject({ ok: false, reason: "error" });
    const malformed = (async (): Promise<Response> => jsonResponse({ tenant_id: "only" })) as typeof fetch;
    expect(await fetchMe(malformed)).toMatchObject({ ok: false, reason: "error" });
  });

  it("preserves preview: true on /api/auth/me and omits it for real sessions", async () => {
    const previewAuth = { ...AUTH, preview: true };
    const preview = await fetchMe(
      (async (): Promise<Response> => jsonResponse(previewAuth)) as typeof fetch,
    );
    expect(preview).toEqual({ ok: true, auth: previewAuth });

    const real = await fetchMe(
      (async (): Promise<Response> => jsonResponse(AUTH)) as typeof fetch,
    );
    expect(real.ok).toBe(true);
    if (real.ok) {
      expect("preview" in real.auth).toBe(false);
      expect(real.auth).toEqual(AUTH);
    }
  });

  it("posts logout and maps response/network outcomes", async () => {
    const seen: string[] = [];
    const okFetch = (async (input: unknown, init?: RequestInit): Promise<Response> => {
      seen.push(`${init?.method ?? "GET"} ${String(input)}`);
      return jsonResponse({ ok: true });
    }) as typeof fetch;
    const failFetch = (async (): Promise<Response> => jsonResponse({ error: "internal" }, 500)) as typeof fetch;
    const network = (async (): Promise<Response> => {
      throw new TypeError("offline");
    }) as typeof fetch;

    const writes: string[] = [];
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        get cookie() {
          return "";
        },
        set cookie(value: string) {
          writes.push(value);
        },
      },
    });
    try {
      expect(await postLogout(okFetch)).toEqual({ ok: true });
      expect(seen).toEqual(["POST /api/auth/logout"]);
      expect(writes).toHaveLength(1);
      expect(writes[0]).toContain(`${SESSION_HINT_COOKIE_NAME}=;`);
      expect(writes[0]).toContain("Max-Age=0");

      writes.length = 0;
      expect(await postLogout(failFetch)).toMatchObject({ ok: false });
      expect(await postLogout(network)).toMatchObject({ ok: false });
      expect(writes).toHaveLength(0);
    } finally {
      if (originalDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        Object.defineProperty(globalThis, "document", originalDocument);
      }
    }
  });
});
