import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { startFakeN8n } from "../apps/server/test/reliability/support/fake-n8n.js";

/**
 * Issue #348 black-box contract: the shipped unified receiver serves
 * tenant-scoped weekly reliability JSON/CSV (authenticated, empty and
 * populated shapes, cross-tenant isolation) and guards the `/reports` shell
 * behind the session/hint cookie contract.
 */

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const LOADER_URL = pathToFileURL(resolve(REPO_ROOT, "eval/loader.mjs")).href;
const RECEIVER_ENTRY = resolve(REPO_ROOT, "src/receiver/app.ts");

const WEEKLY_CSV_HEADER = "week,failures,fix_rate,mttr_minutes";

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

interface WeeklyTopWorkflow {
  workflow_id: string;
  workflowId: string;
  name: string;
  failures: number;
  count: number;
}

interface WeeklyBucket {
  week: string;
  week_start: string;
  failures: number;
  fix_rate: number;
  mttr_minutes: number;
}

interface WeeklyReportBody {
  ok: boolean;
  week: string;
  week_start: string;
  failures: number;
  fixed_failures: number;
  fix_rate: number;
  mttr_minutes: number;
  replay_accuracy: number;
  top_workflows: WeeklyTopWorkflow[];
  weeks: WeeklyBucket[];
}

async function registerTenant(
  base: string,
  input: { email: string; password: string; name: string; slug: string },
): Promise<{ tenantId: string; token: string; response: Response }> {
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: input.email,
      password: input.password,
      tenant_name: input.name,
      tenant_slug: input.slug,
    }),
  });
  const setCookie = response.headers.get("set-cookie") ?? "";
  const token = /kintsugi_session=([^;]+)/.exec(setCookie)?.[1] ?? "";
  const registered = await readJson<RegisteredTenant>(response);
  return { tenantId: registered.tenant_id, token, response };
}

describe("weekly reports and /reports shell on the unified runtime", () => {
  it("serves tenant-scoped weekly JSON/CSV and guards the exported reports shell", async () => {
    const port = await freePort();
    const pgPort = await freePort();
    const artifactsDir = mkdtempSync(
      join(tmpdir(), "kintsugi-reports-contract-artifacts-"),
    );
    const webRoot = mkdtempSync(
      join(tmpdir(), "kintsugi-reports-contract-web-"),
    );
    mkdirSync(join(webRoot, "reports"), { recursive: true });
    writeFileSync(
      join(webRoot, "reports", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi reports</title></head><body>weekly reports shell</body></html>",
    );
    const apiKey = ["reports-runtime", "-n8n-", "api-key"].join("");
    const fakeN8n = await startFakeN8n({
      apiKey,
      failure: { statusCode: 429, message: "Request failed with status code 429" },
    });
    const spawned = spawnReceiver({
      ...process.env,
      PORT: String(port),
      KINTSUGI_PORT: "",
      KINTSUGI_DB_PATH: ":memory:",
      KINTSUGI_EMBEDDED_POSTGRES: "1",
      KINTSUGI_PG_DATA_DIR: "",
      KINTSUGI_SEED_DEMO: "0",
      KINTSUGI_HOOK_MAX_BYTES: "4096",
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

      for (const path of ["/api/reports/weekly", "/api/reports/weekly.csv"]) {
        const unauthenticated = await fetch(`${base}${path}`);
        expect(unauthenticated.status, path).toBe(401);
        expect(await unauthenticated.json(), path).toEqual({
          error: "unauthorized",
        });
      }

      const tenantA = await registerTenant(base, {
        email: "reports-contract-a@example.test",
        password: "reports-contract-password-a",
        name: "Reports Contract A",
        slug: "reports-contract-a",
      });
      expect(tenantA.response.status).toBe(201);
      expect(tenantA.tenantId).not.toBe("");
      expect(tenantA.token).not.toBe("");
      const sessionA = `kintsugi_session=${tenantA.token}`;

      const emptyResponse = await fetch(`${base}/api/reports/weekly`, {
        headers: { cookie: sessionA },
      });
      expect(emptyResponse.status).toBe(200);
      const empty = await readJson<WeeklyReportBody>(emptyResponse);
      expect(empty.ok).toBe(true);
      expect(empty.week).toMatch(/^\d{4}-W\d{2}$/);
      expect(empty.week_start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(empty).toMatchObject({
        failures: 0,
        fixed_failures: 0,
        fix_rate: 0,
        mttr_minutes: 0,
        replay_accuracy: 0,
        top_workflows: [],
        weeks: [],
      });

      const emptyCsvResponse = await fetch(`${base}/api/reports/weekly.csv`, {
        headers: { cookie: sessionA },
      });
      expect(emptyCsvResponse.status).toBe(200);
      expect(emptyCsvResponse.headers.get("content-type") ?? "").toContain(
        "text/csv",
      );
      expect(
        emptyCsvResponse.headers.get("content-disposition") ?? "",
      ).toContain('filename="weekly-report.csv"');
      expect(await emptyCsvResponse.text()).toBe(
        `${WEEKLY_CSV_HEADER}\n${empty.week},0,0,0\n`,
      );

      const createResponse = await fetch(`${base}/api/instances`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: sessionA },
        body: JSON.stringify({
          label: "Reports Contract n8n",
          base_url: fakeN8n.url,
          api_key: apiKey,
        }),
      });
      expect(createResponse.status).toBe(201);
      const created = await readJson<CreatedInstance>(createResponse);
      expect(created.status).toBe("active");
      expect(created.hook_url).toContain(`/hooks/${created.webhook_token}`);
      expect(created.webhook_token).not.toBe("");
      expect(created.webhook_secret).not.toBe("");

      const workflowName = "Reports Contract Flow";
      const hookResponse = await fetch(
        `${base}/hooks/${created.webhook_token}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-kintsugi-secret": created.webhook_secret,
          },
          body: JSON.stringify({
            execution_id: "exec-reports-contract-1",
            workflow_id: fakeN8n.workflowId,
            workflow_name: workflowName,
            workflow: { id: fakeN8n.workflowId, name: workflowName },
            error: { message: "Request failed with status code 429" },
            error_message: "Request failed with status code 429",
          }),
        },
      );
      expect(hookResponse.status).toBe(200);
      const ack = await readJson<HookAck>(hookResponse);
      expect(ack.ok).toBe(true);
      expect(ack.created).toBe(true);
      expect(ack.failure_id).not.toBe("");

      const populatedResponse = await fetch(`${base}/api/reports/weekly`, {
        headers: { cookie: sessionA },
      });
      expect(populatedResponse.status).toBe(200);
      const populated = await readJson<WeeklyReportBody>(populatedResponse);
      expect(populated).toMatchObject({
        ok: true,
        failures: 1,
        fixed_failures: 0,
        fix_rate: 0,
        replay_accuracy: 0,
      });
      expect(populated.top_workflows).toContainEqual({
        workflow_id: fakeN8n.workflowId,
        workflowId: fakeN8n.workflowId,
        name: workflowName,
        failures: 1,
        count: 1,
      });
      expect(populated.weeks).toHaveLength(1);
      expect(populated.weeks[0]).toMatchObject({
        week: populated.week,
        failures: 1,
      });
      expect(populated.weeks[0]?.week_start).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const populatedCsvResponse = await fetch(
        `${base}/api/reports/weekly.csv`,
        { headers: { cookie: sessionA } },
      );
      expect(populatedCsvResponse.status).toBe(200);
      expect(populatedCsvResponse.headers.get("content-type") ?? "").toContain(
        "text/csv",
      );
      expect(await populatedCsvResponse.text()).toBe(
        `${WEEKLY_CSV_HEADER}\n${populated.week},1,0,0\n`,
      );

      const tenantB = await registerTenant(base, {
        email: "reports-contract-b@example.test",
        password: "reports-contract-password-b",
        name: "Reports Contract B",
        slug: "reports-contract-b",
      });
      expect(tenantB.response.status).toBe(201);
      expect(tenantB.tenantId).not.toBe(tenantA.tenantId);
      const sessionB = `kintsugi_session=${tenantB.token}`;
      const tenantBResponse = await fetch(`${base}/api/reports/weekly`, {
        headers: { cookie: sessionB },
      });
      expect(tenantBResponse.status).toBe(200);
      const tenantBReport = await readJson<WeeklyReportBody>(tenantBResponse);
      expect(tenantBReport).toMatchObject({
        ok: true,
        failures: 0,
        fixed_failures: 0,
        fix_rate: 0,
        top_workflows: [],
        weeks: [],
      });
      const tenantBText = JSON.stringify(tenantBReport);
      expect(tenantBText).not.toContain(workflowName);
      expect(tenantBText).not.toContain(fakeN8n.workflowId);

      const reportsRedirect = await fetch(`${base}/reports`, {
        redirect: "manual",
      });
      expect(reportsRedirect.status).toBe(302);
      expect(reportsRedirect.headers.get("location")).toBe("/login");

      const reportsHintShell = await fetch(`${base}/reports`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(reportsHintShell.status).toBe(200);
      expect(reportsHintShell.headers.get("content-type") ?? "").toContain(
        "text/html",
      );
      expect(await reportsHintShell.text()).toContain("weekly reports shell");

      const reportsSessionShell = await fetch(`${base}/reports`, {
        headers: { cookie: sessionA },
      });
      expect(reportsSessionShell.status).toBe(200);
      expect(reportsSessionShell.headers.get("content-type") ?? "").toContain(
        "text/html",
      );
      expect(reportsSessionShell.headers.get("set-cookie") ?? "").toContain(
        "kintsugi_session_hint=1",
      );
      expect(await reportsSessionShell.text()).toContain("weekly reports shell");
    } finally {
      await killIfRunning(spawned);
      await fakeN8n.close();
      rmSync(artifactsDir, { recursive: true, force: true });
      rmSync(webRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
