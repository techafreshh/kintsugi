import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { startFakeN8n } from "../apps/server/test/reliability/support/fake-n8n.js";

/**
 * Issue #343 black-box contract: the shipped unified receiver entrypoint issues
 * hook credentials, enforces signed hook intake (401/400/413, idempotent
 * created:false), exposes the synthetic test-failure route, and runs the
 * capture/redaction/timeline pipeline through its embedded worker.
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

async function killIfRunning(spawned: SpawnedReceiver): Promise<void> {
  if (spawned.child.exitCode === null && spawned.child.signalCode === null) {
    spawned.child.kill("SIGTERM");
    const exited = await Promise.race([
      spawned.exited.then(() => true),
      sleep(5000).then(() => false),
    ]);
    if (!exited && spawned.child.exitCode === null && spawned.child.signalCode === null) {
      spawned.child.kill("SIGKILL");
      await spawned.exited.catch(() => undefined);
    }
  }
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

interface RegisteredTenant {
  status: number;
  token: string;
  tenant_id: string;
}

interface CreatedInstance {
  id: string;
  status: string;
  hook_url: string;
  webhook_token: string;
  webhook_secret: string;
}

interface HookAck {
  ok: boolean;
  failure_id: string;
  created: boolean;
}

interface FailureDetail {
  id: string;
  status: string;
  timeline: Array<{ name: string; type: string; status: string }> | null;
  payload: unknown;
}

interface FailureList {
  failures: Array<{ id: string }>;
}

describe("signed capture intake and synthetic test failure on the unified runtime", () => {
  it("issues hook credentials, enforces capture errors/idempotency, and runs capture through the worker", async () => {
    const port = await freePort();
    const pgPort = await freePort();
    const artifactsDir = mkdtempSync(join(tmpdir(), "kintsugi-capture-contract-artifacts-"));
    const webRoot = mkdtempSync(join(tmpdir(), "kintsugi-capture-contract-web-"));
    const apiKey = ["capture-runtime", "-n8n-", "api-key"].join("");
    const fakeN8n = await startFakeN8n({ apiKey });
    const spawned = spawnReceiver({
      ...process.env,
      PORT: String(port),
      KINTSUGI_PORT: "",
      KINTSUGI_DB_PATH: ":memory:",
      KINTSUGI_EMBEDDED_POSTGRES: "1",
      KINTSUGI_PG_DATA_DIR: "",
      KINTSUGI_SEED_DEMO: "0",
      KINTSUGI_HOOK_MAX_BYTES: "1024",
      KINTSUGI_HOOK_RATE_LIMIT: "100",
      KINTSUGI_HOOK_RATE_WINDOW_MS: "60000",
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

      const registerResponse = await fetch(`${base}/api/auth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "capture-contract@example.test",
          password: "capture-contract-password",
          tenant_name: "Capture Contract",
          tenant_slug: "capture-contract",
        }),
      });
      expect(registerResponse.status).toBe(201);
      const setCookie = registerResponse.headers.get("set-cookie") ?? "";
      const tokenMatch = /kintsugi_session=([^;]+)/.exec(setCookie);
      const registered = await readJson<RegisteredTenant>(registerResponse);
      expect(registered.tenant_id).not.toBe("");
      expect(tokenMatch?.[1]).toBeTruthy();
      const sessionCookie = `kintsugi_session=${tokenMatch?.[1] ?? ""}`;

      const createResponse = await fetch(`${base}/api/instances`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie,
        },
        body: JSON.stringify({
          label: "Capture Contract n8n",
          base_url: fakeN8n.url,
          api_key: apiKey,
        }),
      });
      expect(createResponse.status).toBe(201);
      const created = await readJson<CreatedInstance>(createResponse);
      expect(created.id).not.toBe("");
      expect(created.status).toBe("active");
      expect(created.hook_url).toContain(`/hooks/${created.webhook_token}`);
      expect(created.webhook_token).not.toBe("");
      expect(created.webhook_secret).not.toBe("");
      expect(JSON.stringify(created)).not.toContain(apiKey);

      const hookUrl = `${base}/hooks/${created.webhook_token}`;
      const hookHeaders = {
        "content-type": "application/json",
        "x-kintsugi-secret": created.webhook_secret,
      };
      const authBody = JSON.stringify({ execution_id: "exec-auth-probe" });

      const wrongSecret = await fetch(hookUrl, {
        method: "POST",
        headers: { ...hookHeaders, "x-kintsugi-secret": "wrong-secret" },
        body: authBody,
      });
      expect(wrongSecret.status).toBe(401);
      expect(await wrongSecret.json()).toEqual({ error: "unauthorized" });

      const missingSecret = await fetch(hookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: authBody,
      });
      expect(missingSecret.status).toBe(401);
      expect(await missingSecret.json()).toEqual({ error: "unauthorized" });

      const malformed = await fetch(hookUrl, {
        method: "POST",
        headers: hookHeaders,
        body: "{bad json",
      });
      expect(malformed.status).toBe(400);
      expect(await malformed.json()).toEqual({ error: "invalid_request" });

      const oversizeBody = JSON.stringify({
        execution_id: "exec-oversize",
        pad: "x".repeat(2048),
      });
      expect(Buffer.byteLength(oversizeBody)).toBeGreaterThan(1024);
      const oversize = await fetch(hookUrl, {
        method: "POST",
        headers: hookHeaders,
        body: oversizeBody,
      });
      expect(oversize.status).toBe(413);
      expect(await oversize.json()).toEqual({ error: "payload_too_large" });

      const rawSecretValue = "raw-hook-secret-value-9431";
      const hookPayload = JSON.stringify({
        execution_id: "exec-capture-contract-1",
        workflow: { id: fakeN8n.workflowId },
        error: { message: "Request failed with status code 401" },
        api_key: rawSecretValue,
        credentials: { http: { token: "nested-credentials-secret" } },
      });
      const firstHook = await fetch(hookUrl, {
        method: "POST",
        headers: hookHeaders,
        body: hookPayload,
      });
      expect(firstHook.status).toBe(200);
      const firstAck = await readJson<HookAck>(firstHook);
      expect(firstAck.ok).toBe(true);
      expect(firstAck.created).toBe(true);
      expect(firstAck.failure_id).not.toBe("");

      const duplicateHook = await fetch(hookUrl, {
        method: "POST",
        headers: hookHeaders,
        body: hookPayload,
      });
      expect(duplicateHook.status).toBe(200);
      expect(await duplicateHook.json()).toEqual({
        ok: true,
        failure_id: firstAck.failure_id,
        created: false,
      });

      const unauthTestFailure = await fetch(
        `${base}/api/instances/${created.id}/test-failure`,
        { method: "POST" },
      );
      expect(unauthTestFailure.status).toBe(401);
      expect(await unauthTestFailure.json()).toEqual({ error: "unauthorized" });

      const malformedTestFailure = await fetch(
        `${base}/api/instances/not-a-uuid/test-failure`,
        { method: "POST", headers: { cookie: sessionCookie } },
      );
      expect(malformedTestFailure.status).toBe(404);
      expect(await malformedTestFailure.json()).toEqual({ error: "not_found" });

      const testFailure = await fetch(
        `${base}/api/instances/${created.id}/test-failure`,
        { method: "POST", headers: { cookie: sessionCookie } },
      );
      expect(testFailure.status).toBe(200);
      const testAck = await readJson<HookAck>(testFailure);
      expect(testAck.ok).toBe(true);
      expect(testAck.created).toBe(true);
      expect(testAck.failure_id).not.toBe("");
      expect(testAck.failure_id).not.toBe(firstAck.failure_id);

      const testFailureDetail = await fetch(
        `${base}/api/failures/${testAck.failure_id}`,
        { headers: { cookie: sessionCookie } },
      );
      expect(testFailureDetail.status).toBe(200);

      let detail: FailureDetail | null = null;
      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        const response = await fetch(
          `${base}/api/failures/${firstAck.failure_id}`,
          { headers: { cookie: sessionCookie } },
        );
        expect(response.status).toBe(200);
        const candidate = await readJson<FailureDetail>(response);
        if (
          (candidate.status === "diagnosed" || candidate.status === "patched") &&
          Array.isArray(candidate.timeline) &&
          candidate.timeline.length > 0
        ) {
          detail = candidate;
          break;
        }
        await sleep(200);
      }
      expect(
        detail,
        `failure did not reach diagnosed/patched with a timeline:\n${spawned.logs()}`,
      ).not.toBeNull();
      const settled = detail as FailureDetail;
      expect(settled.id).toBe(firstAck.failure_id);
      expect(["diagnosed", "patched"]).toContain(settled.status);
      expect(Array.isArray(settled.timeline)).toBe(true);
      expect(settled.timeline?.some((node) => node.name === "HTTP Request")).toBe(true);

      const payloadText = JSON.stringify(settled.payload);
      expect(payloadText).not.toContain(rawSecretValue);
      expect(payloadText).not.toContain('"credentials"');
      expect(payloadText).toContain("[REDACTED]");

      const listResponse = await fetch(`${base}/api/failures`, {
        headers: { cookie: sessionCookie },
      });
      expect(listResponse.status).toBe(200);
      const list = await readJson<FailureList>(listResponse);
      expect(
        list.failures.filter((failure) => failure.id === firstAck.failure_id),
      ).toHaveLength(1);

      const snapshot = fakeN8n.snapshot();
      expect(snapshot.executionFetches).toBeGreaterThanOrEqual(1);
      expect(snapshot.workflowReads).toBeGreaterThanOrEqual(1);
    } finally {
      await killIfRunning(spawned);
      await fakeN8n.close();
      rmSync(artifactsDir, { recursive: true, force: true });
      rmSync(webRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
