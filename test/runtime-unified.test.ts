import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEMO_FAILURE_DIAGNOSED_ID,
  DEMO_FAILURE_PATCHED_ID,
  DEMO_FAILURE_VERIFIED_ID,
} from "../apps/server/src/demo/ids.js";

/**
 * Unified runtime integration (issue #339): the real receiver source entrypoint
 * boots with forced embedded Postgres (no external database), applies
 * migrations/RLS, seeds the demo workspace, serves v2 session-scoped REST and
 * legacy routes on one port, and drains cleanly on SIGTERM.
 */

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const LOADER_URL = pathToFileURL(resolve(REPO_ROOT, "eval/loader.mjs")).href;
const RECEIVER_ENTRY = resolve(REPO_ROOT, "src/receiver/app.ts");

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        rejectPort(new Error("no tcp address"));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? rejectPort(error) : resolvePort(port)));
    });
  });
}

interface SpawnedReceiver {
  child: ChildProcess;
  logs(): string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

function spawnReceiver(env: NodeJS.ProcessEnv): SpawnedReceiver {
  const child = spawn(
    process.execPath,
    [
      "--experimental-transform-types",
      "--no-warnings",
      "--import",
      LOADER_URL,
      RECEIVER_ENTRY,
    ],
    { cwd: REPO_ROOT, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  const chunks: string[] = [];
  const push = (chunk: Buffer | string): void => {
    chunks.push(chunk.toString());
  };
  child.stdout?.on("data", push);
  child.stderr?.on("data", push);
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolveExit, rejectExit) => {
      child.once("close", (code, signal) => resolveExit({ code, signal }));
      child.once("error", rejectExit);
    },
  );
  exited.catch(() => undefined);
  return { child, logs: () => chunks.join(""), exited };
}

async function waitForHealthy(
  spawned: SpawnedReceiver,
  port: number,
  timeoutMs = 45_000,
): Promise<void> {
  const url = `http://127.0.0.1:${port}/healthz`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (spawned.child.exitCode !== null || spawned.child.signalCode !== null) {
      throw new Error(`receiver exited before becoming ready:\n${spawned.logs()}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.status === 200 && (await response.text()) === '{"ok":true}') return;
    } catch {
      // Not listening yet.
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${url}:\n${spawned.logs()}`);
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolveResult, rejectResult) => {
    const timer = setTimeout(() => rejectResult(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolveResult(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        rejectResult(error);
      },
    );
  });
}

async function stopWithSignal(
  spawned: SpawnedReceiver,
  signal: NodeJS.Signals,
  budgetMs: number,
): Promise<{ code: number | null; signal: NodeJS.Signals | null; logs: string }> {
  spawned.child.kill(signal);
  try {
    const exit = await withTimeout(
      spawned.exited,
      budgetMs,
      `receiver did not exit within ${budgetMs}ms`,
    );
    return { ...exit, logs: spawned.logs() };
  } catch (error) {
    if (spawned.child.exitCode === null && spawned.child.signalCode === null) {
      spawned.child.kill("SIGKILL");
      await spawned.exited.catch(() => undefined);
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${message}\n${spawned.logs()}`);
  }
}

async function killIfRunning(spawned: SpawnedReceiver): Promise<void> {
  if (spawned.child.exitCode === null && spawned.child.signalCode === null) {
    spawned.child.kill("SIGTERM");
    const exited = await Promise.race([
      spawned.exited.then(() => true),
      sleep(3000).then(() => false),
    ]);
    if (!exited && spawned.child.exitCode === null && spawned.child.signalCode === null) {
      spawned.child.kill("SIGKILL");
      await spawned.exited.catch(() => undefined);
    }
  }
}

describe("unified receiver runtime", () => {
  it("serves the seeded v2 API and legacy routes over embedded Postgres and drains on SIGTERM", async () => {
    const port = await freePort();
    const pgPort = await freePort();
    const artifactsDir = mkdtempSync(join(tmpdir(), "kintsugi-runtime-artifacts-"));
    const webRoot = mkdtempSync(join(tmpdir(), "kintsugi-runtime-web-"));
    writeFileSync(
      join(webRoot, "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi runtime</title></head><body>runtime web shell</body></html>",
    );
    mkdirSync(join(webRoot, "app"), { recursive: true });
    writeFileSync(
      join(webRoot, "app", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi app</title></head><body>authenticated app shell</body></html>",
    );
    mkdirSync(join(webRoot, "instances"), { recursive: true });
    writeFileSync(
      join(webRoot, "instances", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi instances</title></head><body>instances onboarding shell</body></html>",
    );
    mkdirSync(join(webRoot, "app", "approvals"), { recursive: true });
    writeFileSync(
      join(webRoot, "app", "approvals", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi approvals</title></head><body>approvals queue shell</body></html>",
    );
    mkdirSync(join(webRoot, "audit"), { recursive: true });
    writeFileSync(
      join(webRoot, "audit", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi audit</title></head><body>audit log shell</body></html>",
    );
    mkdirSync(join(webRoot, "demo"), { recursive: true });
    writeFileSync(
      join(webRoot, "demo", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi demo</title></head><body>Public demo Demo data</body></html>",
    );
    const spawned = spawnReceiver({
      ...process.env,
      PORT: String(port),
      KINTSUGI_PORT: "",
      KINTSUGI_DB_PATH: ":memory:",
      KINTSUGI_EMBEDDED_POSTGRES: "1",
      KINTSUGI_PG_DATA_DIR: "",
      KINTSUGI_SEED_DEMO: "",
      DATABASE_URL: "",
      POSTGRES_HOST: "127.0.0.1",
      POSTGRES_PORT: String(pgPort),
      POSTGRES_USER: "kintsugi",
      POSTGRES_PASSWORD: "",
      POSTGRES_DB: "kintsugi",
      KINTSUGI_ARTIFACTS_DIR: artifactsDir,
      KINTSUGI_WEB_ROOT: webRoot,
      KINTSUGI_ENCRYPTION_KEY: "",
      KINTSUGI_ENCRYPTION_KEY_ID: "",
      KINTSUGI_MOCK_LLM: "",
      KINTSUGI_MOCK_LLM_SCENARIO: "",
      MOCK_LLM_SCENARIO: "",
      MOCK_LLM_RESPONSE: "",
      LLM_PROVIDER: "",
      OPENROUTER_API_KEY: "",
      OPENROUTER_BASE_URL: "",
      DEEPSEEK_API_KEY: "",
      DEEPSEEK_BASE_URL: "",
      TINYFISH_API_KEY: "",
      TINYFISH_API_BASE_URL: "",
      N8N_BASE_URL: "",
      N8N_API_KEY: "",
      KINTSUGI_RUNNER_URL: "",
      KINTSUGI_RUNNER_TOKEN_SECRET: "",
      DASHBOARD_TOKEN: "",
      KINTSUGI_PUBLIC_URL: "",
    });
    const base = `http://127.0.0.1:${port}`;
    try {
      await waitForHealthy(spawned, port);

      const firstMetrics = await fetch(`${base}/metrics`);
      expect(firstMetrics.status).toBe(200);
      expect(firstMetrics.headers.get("content-type")).toBe(
        "text/plain; version=0.0.4; charset=utf-8",
      );
      const firstMetricsBody = await firstMetrics.text();
      expect(firstMetricsBody).toContain(
        "# TYPE kintsugi_http_requests_total counter",
      );
      const requestSample = 'kintsugi_http_requests_total{method="GET"}';
      const firstRequestCount = Number(
        firstMetricsBody
          .split("\n")
          .find((line) => line.startsWith(`${requestSample} `))
          ?.slice(requestSample.length + 1),
      );
      expect(Number.isFinite(firstRequestCount)).toBe(true);

      const healthAfterMetrics = await fetch(`${base}/healthz`);
      expect(healthAfterMetrics.status).toBe(200);
      const secondMetrics = await fetch(`${base}/metrics`);
      expect(secondMetrics.status).toBe(200);
      const secondMetricsBody = await secondMetrics.text();
      const secondRequestCount = Number(
        secondMetricsBody
          .split("\n")
          .find((line) => line.startsWith(`${requestSample} `))
          ?.slice(requestSample.length + 1),
      );
      expect(secondRequestCount).toBeGreaterThan(firstRequestCount);
      expect(secondMetricsBody).toContain(
        'kintsugi_http_responses_total{status="200"}',
      );

      const demoResponse = await fetch(`${base}/api/demo`);
      expect(demoResponse.status).toBe(200);
      const demo = (await demoResponse.json()) as {
        ok: boolean;
        tenant: { slug: string; name: string };
        failures: Array<{ id: string; status: string }>;
      };
      expect(demo.ok).toBe(true);
      expect(demo.tenant.slug).toBe("demo");
      expect(demo.failures).toHaveLength(3);
      expect(
        Object.fromEntries(
          demo.failures.map((failure) => [failure.id, failure.status]),
        ),
      ).toEqual({
        [DEMO_FAILURE_VERIFIED_ID]: "verified",
        [DEMO_FAILURE_PATCHED_ID]: "patched",
        [DEMO_FAILURE_DIAGNOSED_ID]: "diagnosed",
      });

      const detailResponse = await fetch(
        `${base}/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
      );
      expect(detailResponse.status).toBe(200);
      const detail = (await detailResponse.json()) as {
        ok: boolean;
        id: string;
        diagnosis: { failure_class: string };
        patches: unknown[];
        replays: unknown[];
      };
      expect(detail.ok).toBe(true);
      expect(detail.id).toBe(DEMO_FAILURE_VERIFIED_ID);
      expect(detail.diagnosis.failure_class).toBe("rate_limit");
      expect(detail.patches).toHaveLength(1);
      expect(detail.replays).toHaveLength(1);
      const detailText = JSON.stringify(detail);
      for (const forbidden of [
        "tenant_id",
        "artifact_key",
        "audit_summary",
        '"traces"',
        '"llm_traces"',
      ]) {
        expect(detailText, forbidden).not.toContain(forbidden);
      }

      const unknownDetail = await fetch(
        `${base}/api/demo/failures/00000000-0000-4000-8000-000000000099`,
      );
      expect(unknownDetail.status).toBe(404);
      expect(await unknownDetail.json()).toEqual({ error: "not_found" });

      const demoPost = await fetch(`${base}/api/demo`, { method: "POST" });
      expect(demoPost.status).toBe(405);
      expect(await demoPost.json()).toEqual({ error: "method_not_allowed" });

      for (const demoPath of ["/demo", "/demo/"]) {
        const demoHtml = await fetch(`${base}${demoPath}`, {
          redirect: "manual",
        });
        expect(demoHtml.status, demoPath).toBe(200);
        expect(demoHtml.headers.get("content-type") ?? "", demoPath).toContain(
          "text/html",
        );
        expect(await demoHtml.text(), demoPath).toContain("Demo data");
      }

      for (const path of [
        "/api/failures",
        "/api/instances",
        "/api/audit",
        "/api/reports/weekly",
        "/api/auth/me",
      ]) {
        const response = await fetch(`${base}${path}`);
        expect(response.status, path).toBe(401);
        expect(await response.json(), path).toEqual({ error: "unauthorized" });
      }

      const appRedirect = await fetch(`${base}/app`, { redirect: "manual" });
      expect(appRedirect.status).toBe(302);
      expect(appRedirect.headers.get("location")).toBe("/login");
      const instancesRedirect = await fetch(`${base}/instances`, {
        redirect: "manual",
      });
      expect(instancesRedirect.status).toBe(302);
      expect(instancesRedirect.headers.get("location")).toBe("/login");
      const approvalsRedirect = await fetch(`${base}/app/approvals`, {
        redirect: "manual",
      });
      expect(approvalsRedirect.status).toBe(302);
      expect(approvalsRedirect.headers.get("location")).toBe("/login");
      const auditRedirect = await fetch(`${base}/audit`, {
        redirect: "manual",
      });
      expect(auditRedirect.status).toBe(302);
      expect(auditRedirect.headers.get("location")).toBe("/login");
      const auditHintShell = await fetch(`${base}/audit`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(auditHintShell.status).toBe(200);
      expect(auditHintShell.headers.get("content-type") ?? "").toContain(
        "text/html",
      );
      expect(await auditHintShell.text()).toContain("audit log shell");

      const appShell = await fetch(`${base}/app`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(appShell.status).toBe(200);
      expect(appShell.headers.get("content-type") ?? "").toContain("text/html");
      expect(await appShell.text()).toContain("authenticated app shell");

      const approvalsShell = await fetch(`${base}/app/approvals`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(approvalsShell.status).toBe(200);
      expect(approvalsShell.headers.get("content-type") ?? "").toContain(
        "text/html",
      );
      expect(await approvalsShell.text()).toContain("approvals queue shell");

      const hintMe = await fetch(`${base}/api/auth/me`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(hintMe.status).toBe(401);
      expect(await hintMe.json()).toEqual({ error: "unauthorized" });

      for (const contentType of ["application/json", "application/x-www-form-urlencoded"]) {
        const malformedLogin = await fetch(`${base}/api/auth/login`, {
          method: "POST",
          headers: { "content-type": contentType },
          body: "{bad",
        });
        expect(malformedLogin.status, contentType).toBe(400);
        expect(await malformedLogin.json(), contentType).toEqual({ error: "invalid_request" });
      }

      const invalidLogin = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(invalidLogin.status).toBe(400);
      expect(await invalidLogin.json()).toEqual({ error: "invalid_request" });

      const wrongLogin = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "nobody@example.com", password: "wrong-password" }),
      });
      expect(wrongLogin.status).toBe(401);
      expect(await wrongLogin.json()).toEqual({ error: "invalid_credentials" });

      async function register(
        path: string,
        body: Record<string, unknown>,
      ): Promise<{
        status: number;
        token: string;
        cookies: string[];
        json: {
          tenant_id: string;
          tenant_slug: string;
          user_id: string;
          role: string;
          email: string;
        };
      }> {
        const response = await fetch(`${base}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await response.json()) as {
          tenant_id: string;
          tenant_slug: string;
          user_id: string;
          role: string;
          email: string;
        };
        const cookies = response.headers.getSetCookie();
        const setCookie = response.headers.get("set-cookie") ?? "";
        const match = /kintsugi_session=([^;]+)/.exec(setCookie);
        return {
          status: response.status,
          token: match?.[1] ?? "",
          cookies,
          json,
        };
      }

      const reservedDemo = await register("/api/auth/register", {
        email: "runtime-demo@example.test",
        password: "runtime-password-0",
        tenant_name: "Demo",
        tenant_slug: "demo",
      });
      expect(reservedDemo.status).toBe(409);
      expect(reservedDemo.token).toBe("");
      expect(reservedDemo.json).toEqual({ error: "tenant_exists" });

      const firstTenant = await register("/api/auth/register", {
        email: "runtime-one@example.test",
        password: "runtime-password-1",
        tenant_name: "Runtime One",
        tenant_slug: "runtime-one",
      });
      expect(firstTenant.status).toBe(201);
      expect(firstTenant.token).not.toBe("");
      expect(firstTenant.cookies).toHaveLength(2);
      expect(
        firstTenant.cookies.some((value) =>
          value.startsWith("kintsugi_session="),
        ),
      ).toBe(true);
      expect(
        firstTenant.cookies.some((value) =>
          value.startsWith("kintsugi_session_hint=1"),
        ),
      ).toBe(true);
      expect(firstTenant.json).toMatchObject({
        tenant_slug: "runtime-one",
        role: "owner",
        email: "runtime-one@example.test",
      });

      const firstAudit = await fetch(`${base}/api/audit`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(firstAudit.status).toBe(200);
      expect(firstAudit.headers.get("cache-control")).toBe("no-store");
      const firstAuditBody = (await firstAudit.json()) as {
        ok: boolean;
        events: Array<Record<string, unknown>>;
        audit_events: Array<Record<string, unknown>>;
      };
      expect(firstAuditBody.ok).toBe(true);
      expect(firstAuditBody.events).toHaveLength(1);
      expect(firstAuditBody.audit_events).toEqual(firstAuditBody.events);
      const firstAuditEvent = firstAuditBody.events[0];
      expect(firstAuditEvent).toMatchObject({
        tenant_id: firstTenant.json.tenant_id,
        actor: "runtime-one@example.test",
        action: "workspace_registered",
        target: firstTenant.json.tenant_id,
        prev_hash: "0".repeat(64),
      });
      expect(firstAuditEvent.hash).toMatch(/^[0-9a-f]{64}$/);
      const firstAuditEventId = String(firstAuditEvent.id);

      const firstVerify = await fetch(`${base}/api/audit/verify`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(firstVerify.status).toBe(200);
      expect(firstVerify.headers.get("cache-control")).toBe("no-store");
      expect(await firstVerify.text()).toBe('{"valid":true}');

      const secondTenant = await register("/api/auth/signup", {
        email: "runtime-two@example.test",
        password: "runtime-password-2",
        tenant_name: "Runtime Two",
        tenant_slug: "runtime-two",
      });
      expect(secondTenant.status).toBe(201);
      expect(secondTenant.json.tenant_id).not.toBe(firstTenant.json.tenant_id);

      const secondAudit = await fetch(`${base}/api/audit`, {
        headers: { cookie: `kintsugi_session=${secondTenant.token}` },
      });
      expect(secondAudit.status).toBe(200);
      expect(secondAudit.headers.get("cache-control")).toBe("no-store");
      const secondAuditBody = (await secondAudit.json()) as {
        events: Array<Record<string, unknown>>;
      };
      expect(secondAuditBody.events).toHaveLength(1);
      expect(secondAuditBody.events[0]).toMatchObject({
        tenant_id: secondTenant.json.tenant_id,
        actor: "runtime-two@example.test",
        action: "workspace_registered",
        target: secondTenant.json.tenant_id,
        prev_hash: "0".repeat(64),
      });
      expect(
        secondAuditBody.events.some((event) => event.id === firstAuditEventId),
      ).toBe(false);

      const firstAuditAfterSecond = await fetch(`${base}/api/audit`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      const firstEventsAfterSecond = (
        (await firstAuditAfterSecond.json()) as {
          events: Array<Record<string, unknown>>;
        }
      ).events;
      expect(firstEventsAfterSecond).toHaveLength(1);
      expect(
        firstEventsAfterSecond.some(
          (event) => event.tenant_id !== firstTenant.json.tenant_id,
        ),
      ).toBe(false);

      for (const token of [firstTenant.token, secondTenant.token]) {
        const verify = await fetch(`${base}/api/audit/verify`, {
          headers: { cookie: `kintsugi_session=${token}` },
        });
        expect(verify.status).toBe(200);
        expect(await verify.text()).toBe('{"valid":true}');
      }

      const auditSessionShell = await fetch(`${base}/audit`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(auditSessionShell.status).toBe(200);
      expect(await auditSessionShell.text()).toContain("audit log shell");
      expect(auditSessionShell.headers.get("set-cookie") ?? "").toContain(
        "kintsugi_session_hint=1",
      );

      for (const path of [
        "/api/failures",
        "/api/approvals",
        "/api/audit",
        "/api/reports/weekly",
      ]) {
        const response = await fetch(`${base}${path}`, {
          headers: { cookie: `kintsugi_session=${firstTenant.token}` },
        });
        expect(response.status, path).toBe(200);
      }
      const approvalsList = await fetch(`${base}/api/approvals`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(await approvalsList.json()).toEqual({
        ok: true,
        approvals: [],
        queue: [],
      });

      const firstMe = await fetch(`${base}/api/auth/me`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(firstMe.status).toBe(200);
      expect(await firstMe.json()).toEqual({
        tenant_id: firstTenant.json.tenant_id,
        user_id: firstTenant.json.user_id,
        role: "owner",
      });

      const secondMe = await fetch(`${base}/api/auth/me`, {
        headers: { cookie: `kintsugi_session=${secondTenant.token}` },
      });
      expect(secondMe.status).toBe(200);
      expect(await secondMe.json()).toEqual({
        tenant_id: secondTenant.json.tenant_id,
        user_id: secondTenant.json.user_id,
        role: "owner",
      });

      const registeredLogin = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "runtime-one@example.test",
          password: "runtime-password-1",
          tenant_slug: "runtime-one",
        }),
      });
      expect(registeredLogin.status).toBe(200);
      expect(await registeredLogin.json()).toEqual({
        tenant_id: firstTenant.json.tenant_id,
        user_id: firstTenant.json.user_id,
        role: "owner",
      });

      const sessionCookie = `kintsugi_session=${firstTenant.token}`;
      const missingPatchId = "99999999-9999-4999-8999-999999999991";
      const missingPatch = await fetch(`${base}/api/patches/${missingPatchId}`, {
        headers: { cookie: sessionCookie },
      });
      expect(missingPatch.status).toBe(404);
      expect(await missingPatch.json()).toEqual({ error: "not_found" });

      const malformedReject = await fetch(
        `${base}/api/patches/${missingPatchId}/reject`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
          },
          body: "{bad",
        },
      );
      expect(malformedReject.status).toBe(400);
      expect(await malformedReject.json()).toEqual({ error: "invalid_request" });

      const instanceList = await fetch(`${base}/api/instances`, {
        headers: { cookie: sessionCookie },
      });
      expect(instanceList.status).toBe(200);
      expect(await instanceList.json()).toEqual({ instances: [] });

      const runtimeApiKey = ["runtime", "-n8n-", "api-key"].join("");
      const instanceCreate = await fetch(`${base}/api/instances`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie,
        },
        body: JSON.stringify({
          label: "Runtime n8n",
          base_url: base,
          api_key: runtimeApiKey,
        }),
      });
      expect(instanceCreate.status).toBe(201);
      const created = (await instanceCreate.json()) as {
        id: string;
        status: string;
        hook_url: string;
        webhook_token: string;
        webhook_secret: string;
        health_status: string;
      };
      expect(created.id).not.toBe("");
      expect(created.status).toBe("active");
      expect(created.health_status).toBe("unreachable");
      expect(created.hook_url).toContain(`/hooks/${created.webhook_token}`);
      expect(created.webhook_secret).not.toBe("");
      expect(JSON.stringify(created)).not.toContain(runtimeApiKey);

      const errorWorkflow = await fetch(
        `${base}/api/instances/${created.id}/error-workflow`,
        { headers: { cookie: sessionCookie } },
      );
      expect(errorWorkflow.status).toBe(200);
      expect(errorWorkflow.headers.get("content-disposition")).toBe(
        'attachment; filename="kintsugi-error-workflow.json"',
      );
      const workflow = (await errorWorkflow.json()) as {
        nodes: Array<{ type: string; parameters: Record<string, unknown> }>;
      };
      expect(
        workflow.nodes.some(
          (node) => node.type === "n8n-nodes-base.errorTrigger",
        ),
      ).toBe(true);
      const placeholderHttp = workflow.nodes.find(
        (node) => node.type === "n8n-nodes-base.httpRequest",
      );
      expect(placeholderHttp?.parameters).toMatchObject({
        method: "POST",
        url: `${base}/hooks/REPLACE_WITH_WEBHOOK_TOKEN`,
      });

      const queriedWorkflow = await fetch(
        `${base}/api/instances/${created.id}/error-workflow` +
          `?token=${created.webhook_token}&secret=${created.webhook_secret}`,
        { headers: { cookie: sessionCookie } },
      );
      expect(queriedWorkflow.status).toBe(200);
      const queriedRaw = await queriedWorkflow.text();
      expect(queriedRaw).not.toContain(created.webhook_token);
      expect(queriedRaw).not.toContain(created.webhook_secret);
      const queried = JSON.parse(queriedRaw) as {
        nodes: Array<{ type: string; parameters: Record<string, unknown> }>;
      };
      const queriedHttp = queried.nodes.find(
        (node) => node.type === "n8n-nodes-base.httpRequest",
      );
      expect(queriedHttp?.parameters).toMatchObject({
        url: `${base}/hooks/REPLACE_WITH_WEBHOOK_TOKEN`,
      });
      const queriedHeaders = queriedHttp?.parameters.headerParameters as {
        parameters: Array<{ name: string; value: string }>;
      };
      expect(queriedHeaders.parameters).toContainEqual({
        name: "x-kintsugi-secret",
        value: "REPLACE_WITH_WEBHOOK_SECRET",
      });

      const substitutedWorkflow = await fetch(
        `${base}/api/instances/${created.id}/error-workflow`,
        {
          headers: {
            cookie: sessionCookie,
            "x-kintsugi-webhook-token": created.webhook_token,
            "x-kintsugi-webhook-secret": created.webhook_secret,
          },
        },
      );
      expect(substitutedWorkflow.status).toBe(200);
      const substituted = (await substitutedWorkflow.json()) as {
        nodes: Array<{ type: string; parameters: Record<string, unknown> }>;
      };
      const substitutedHttp = substituted.nodes.find(
        (node) => node.type === "n8n-nodes-base.httpRequest",
      );
      expect(substitutedHttp?.parameters).toMatchObject({
        url: `http://127.0.0.1:${port}/hooks/${created.webhook_token}`,
      });
      const headerParameters = substitutedHttp?.parameters.headerParameters as {
        parameters: Array<{ name: string; value: string }>;
      };
      expect(headerParameters.parameters).toContainEqual({
        name: "x-kintsugi-secret",
        value: created.webhook_secret,
      });

      const rotatedInstance = await fetch(
        `${base}/api/instances/${created.id}/rotate-key`,
        { method: "POST", headers: { cookie: sessionCookie } },
      );
      expect(rotatedInstance.status).toBe(200);
      const rotated = (await rotatedInstance.json()) as {
        rotated: boolean;
        webhook_secret: string;
      };
      expect(rotated.rotated).toBe(true);
      expect(rotated.webhook_secret).not.toBe(created.webhook_secret);

      const disconnectedInstance = await fetch(
        `${base}/api/instances/${created.id}`,
        { method: "DELETE", headers: { cookie: sessionCookie } },
      );
      expect(disconnectedInstance.status).toBe(200);
      expect(await disconnectedInstance.json()).toEqual({
        ok: true,
        id: created.id,
        status: "disconnected",
      });

      const disconnectedWorkflow = await fetch(
        `${base}/api/instances/${created.id}/error-workflow`,
        { headers: { cookie: sessionCookie } },
      );
      expect(disconnectedWorkflow.status).toBe(404);
      expect(await disconnectedWorkflow.json()).toEqual({ error: "not_found" });

      const instancesShell = await fetch(`${base}/instances`, {
        headers: { cookie: sessionCookie },
      });
      expect(instancesShell.status).toBe(200);
      expect(instancesShell.headers.get("set-cookie") ?? "").toContain(
        "kintsugi_session_hint=1",
      );
      expect(await instancesShell.text()).toContain("instances onboarding shell");

      const unknownHook = await fetch(`${base}/hooks/unknown`, { method: "POST" });
      expect(unknownHook.status).toBe(404);
      expect(await unknownHook.json()).toEqual({ error: "not_found" });

      const landing = await fetch(`${base}/`);
      expect(landing.status).toBe(200);
      expect(landing.headers.get("content-type") ?? "").toContain("text/html");
      expect(await landing.text()).toContain("runtime web shell");

      const dashboard = await fetch(`${base}/dashboard`);
      expect(dashboard.status).toBe(200);
      expect(dashboard.headers.get("content-type") ?? "").toContain("text/html");
      expect(await dashboard.text()).toContain("kintsugi dashboard");

      const malformedHook = await fetch(`${base}/error-hook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{broken",
      });
      expect(malformedHook.status).toBe(400);
      expect(await malformedHook.json()).toEqual({ ok: false, error: "invalid JSON" });

      const result = await stopWithSignal(spawned, "SIGTERM", 8000);
      expect(result.code).toBe(0);
      expect(result.signal).toBeNull();
      expect(result.logs).toContain("kintsugi receiver stopping (SIGTERM)");
      expect(result.logs).toContain('"database_mode":"embedded"');
    } finally {
      await killIfRunning(spawned);
      rmSync(artifactsDir, { recursive: true, force: true });
      rmSync(webRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
