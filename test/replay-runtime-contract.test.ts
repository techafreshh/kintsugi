import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEMO_FAILURE_PATCHED_ID,
  DEMO_FAILURE_VERIFIED_ID,
  DEMO_PATCH_VERIFIED_ID,
  DEMO_REPLAY_VERIFIED_ID,
} from "../apps/server/src/demo/ids.js";
import { startFakeN8n } from "../apps/server/test/reliability/support/fake-n8n.js";
import { startFakeRunner } from "../e2e/fixtures/fake-runner.js";

/**
 * Issue #345 black-box contract: the shipped unified receiver entrypoint
 * queues and executes both `runner` and `test-run` replays through its
 * embedded worker, persists five-assertion reports with mocked-call and
 * violation metrics, exposes them via failure detail/read/artifact routes, and
 * keeps the public demo replay projection and auth guards intact.
 */

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const LOADER_URL = pathToFileURL(resolve(REPO_ROOT, "eval/loader.mjs")).href;
const RECEIVER_ENTRY = resolve(REPO_ROOT, "src/receiver/app.ts");

const ASSERTION_NAMES = [
  "failing_node_succeeds",
  "zero_live_outbound_calls",
  "expected_downstream_call_counts",
  "output_shape",
  "timeout",
] as const;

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

interface ReplayAssertionView {
  name: string;
  type?: string;
  passed: boolean;
  message?: string | null;
}

interface ReplayView {
  id: string;
  replay_id?: string;
  status: string;
  runner_type: string;
  outcome: string | null;
  assertions: ReplayAssertionView[];
  mocked_calls: number;
  violations: number;
  logs_object_key: string | null;
  duration_ms: number;
  replay?: ReplayView;
}

interface PatchView {
  id: string;
  status: string;
}

interface FailureDetailView {
  id: string;
  status: string;
  diagnosis: { failure_class?: string | null; rule_hits?: string[] } | null;
  patches: PatchView[];
  replays: ReplayView[];
}

interface ReplayListBody {
  replays: ReplayView[];
}

interface DemoReplayView {
  id?: string;
  runner_type?: string;
  mocked_calls?: number;
  violations?: number;
  assertions?: unknown[];
  status?: string;
  outcome?: string | null;
}

interface DemoDetailView {
  replays: DemoReplayView[];
}

async function pollFailureReady(
  base: string,
  failureId: string,
  sessionCookie: string,
  timeoutMs = 30_000,
): Promise<FailureDetailView> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(`${base}/api/failures/${failureId}`, {
      headers: { cookie: sessionCookie },
    });
    if (response.status === 200) {
      const candidate = await readJson<FailureDetailView>(response);
      if (candidate.status === "patched" && candidate.patches.length > 0) {
        return candidate;
      }
    }
    await sleep(200);
  }
  throw new Error(`failure ${failureId} did not reach patched with a patch`);
}

async function pollReplayTerminal(
  base: string,
  replayId: string,
  sessionCookie: string,
  timeoutMs = 25_000,
): Promise<ReplayView> {
  const deadline = Date.now() + timeoutMs;
  let last: ReplayView | null = null;
  while (Date.now() < deadline) {
    const response = await fetch(`${base}/api/replays/${replayId}`, {
      headers: { cookie: sessionCookie },
    });
    if (response.status === 200) {
      last = await readJson<ReplayView>(response);
      if (last.outcome !== null && last.outcome !== "queued") return last;
    }
    await sleep(150);
  }
  throw new Error(
    `replay ${replayId} did not finish: ${JSON.stringify(last)}`,
  );
}

describe("replay verification on the unified runtime", () => {
  it("queues runner and test-run replays, persists reports/artifacts, and serves the demo projection", async () => {
    const port = await freePort();
    const pgPort = await freePort();
    const artifactsDir = mkdtempSync(join(tmpdir(), "kintsugi-replay-contract-artifacts-"));
    const webRoot = mkdtempSync(join(tmpdir(), "kintsugi-replay-contract-web-"));
    const apiKey = ["replay-runtime", "-n8n-", "api-key"].join("");
    const runnerSecret = "replay-runtime-runner-secret-0123456789abcdef";
    const fakeN8n = await startFakeN8n({
      apiKey,
      evaluationTrigger: true,
      failure: { statusCode: 429, message: "Request failed with status code 429" },
    });
    const fakeRunner = await startFakeRunner({ secret: runnerSecret });
    const spawned = spawnReceiver({
      ...process.env,
      PORT: String(port),
      KINTSUGI_PORT: "",
      KINTSUGI_DB_PATH: ":memory:",
      KINTSUGI_EMBEDDED_POSTGRES: "1",
      KINTSUGI_PG_DATA_DIR: "",
      KINTSUGI_SEED_DEMO: "1",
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
      KINTSUGI_RUNNER_URL: fakeRunner.url,
      KINTSUGI_RUNNER_TOKEN_SECRET: runnerSecret,
      DASHBOARD_TOKEN: "",
      KINTSUGI_PUBLIC_URL: "",
    });
    const base = `http://127.0.0.1:${port}`;
    try {
      await waitForHealthy(spawned, port);

      const unauthPost = await fetch(
        `${base}/api/patches/${DEMO_PATCH_VERIFIED_ID}/replay`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ strategy: "runner" }),
        },
      );
      expect(unauthPost.status).toBe(401);
      expect(await unauthPost.json()).toEqual({ error: "unauthorized" });

      const unauthGet = await fetch(
        `${base}/api/patches/${DEMO_PATCH_VERIFIED_ID}/replay`,
      );
      expect(unauthGet.status).toBe(401);
      expect(await unauthGet.json()).toEqual({ error: "unauthorized" });

      const unauthReplayRead = await fetch(
        `${base}/api/replays/${DEMO_REPLAY_VERIFIED_ID}`,
      );
      expect(unauthReplayRead.status).toBe(401);
      expect(await unauthReplayRead.json()).toEqual({ error: "unauthorized" });

      const demoVerifiedResponse = await fetch(
        `${base}/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
      );
      expect(demoVerifiedResponse.status).toBe(200);
      const demoVerified = await readJson<DemoDetailView>(demoVerifiedResponse);
      const demoRunnerReplay = demoVerified.replays.find(
        (replay) => replay.runner_type === "runner",
      );
      expect(demoRunnerReplay).toBeDefined();
      expect(demoRunnerReplay?.mocked_calls).toBe(2);
      expect(demoRunnerReplay?.violations).toBe(0);
      expect(demoRunnerReplay?.assertions).toHaveLength(5);

      const demoPatchedResponse = await fetch(
        `${base}/api/demo/failures/${DEMO_FAILURE_PATCHED_ID}`,
      );
      expect(demoPatchedResponse.status).toBe(200);
      const demoPatched = await readJson<DemoDetailView>(demoPatchedResponse);
      expect(
        demoPatched.replays.some((replay) => replay.runner_type === "test-run"),
      ).toBe(true);

      const registerResponse = await fetch(`${base}/api/auth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "replay-contract@example.test",
          password: "replay-contract-password",
          tenant_name: "Replay Contract",
          tenant_slug: "replay-contract",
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
          label: "Replay Contract n8n",
          base_url: fakeN8n.url,
          api_key: apiKey,
        }),
      });
      expect(createResponse.status).toBe(201);
      const created = await readJson<CreatedInstance>(createResponse);
      expect(created.status).toBe("active");
      expect(created.webhook_token).not.toBe("");
      expect(created.webhook_secret).not.toBe("");
      expect(JSON.stringify(created)).not.toContain(apiKey);

      const failureExecutionId = "exec-replay-contract-429";
      const hookResponse = await fetch(`${base}/hooks/${created.webhook_token}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-kintsugi-secret": created.webhook_secret,
        },
        body: JSON.stringify({
          execution_id: failureExecutionId,
          workflow_id: fakeN8n.workflowId,
          workflow: { id: fakeN8n.workflowId },
          error: { message: "Request failed with status code 429" },
          error_message: "Request failed with status code 429",
        }),
      });
      expect(hookResponse.status).toBe(200);
      const hookAck = await readJson<HookAck>(hookResponse);
      expect(hookAck.ok).toBe(true);
      expect(hookAck.created).toBe(true);
      const failureId = hookAck.failure_id;

      const detailReady = await pollFailureReady(base, failureId, sessionCookie);
      expect(detailReady.diagnosis?.failure_class).toBe("rate_limit");
      expect(detailReady.diagnosis?.rule_hits).toContain("http_429");
      const patch = detailReady.patches[detailReady.patches.length - 1];
      expect(patch).toBeDefined();
      expect(patch?.status).toBe("patch_ready");
      const patchId = String(patch?.id);

      const runnerQueueResponse = await fetch(
        `${base}/api/patches/${patchId}/replay`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
          },
          body: JSON.stringify({ strategy: "runner" }),
        },
      );
      expect(runnerQueueResponse.status).toBe(202);
      const runnerQueued = await readJson<ReplayView>(runnerQueueResponse);
      const runnerReplayId = runnerQueued.id;
      expect(runnerReplayId).not.toBe("");
      expect(runnerQueued.runner_type).toBe("runner");
      expect(runnerQueued.status).toBe("queued");
      expect(runnerQueued.assertions.map((assertion) => assertion.name)).toEqual([
        ...ASSERTION_NAMES,
      ]);

      const runnerReplay = await pollReplayTerminal(
        base,
        runnerReplayId,
        sessionCookie,
      );
      expect(runnerReplay.status).toBe("passed");
      expect(runnerReplay.outcome).toBe("passed");
      expect(runnerReplay.runner_type).toBe("runner");
      expect(runnerReplay.assertions).toHaveLength(5);
      expect(runnerReplay.assertions.map((assertion) => assertion.name)).toEqual([
        ...ASSERTION_NAMES,
      ]);
      expect(runnerReplay.assertions.every((assertion) => assertion.passed)).toBe(true);
      expect(runnerReplay.mocked_calls).toBe(1);
      expect(runnerReplay.violations).toBe(0);
      expect(typeof runnerReplay.logs_object_key).toBe("string");

      const runnerJobs = fakeRunner.snapshot().jobs;
      expect(runnerJobs).toHaveLength(1);
      expect(runnerJobs[0]).toMatchObject({
        replayId: runnerReplayId,
        patchId,
        runnerType: "runner",
        tokenVerified: true,
      });
      expect(fakeRunner.snapshot().invalidTokens).toBe(0);

      const testRunQueueResponse = await fetch(
        `${base}/api/patches/${patchId}/replay`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
          },
          body: JSON.stringify({ strategy: "test-run" }),
        },
      );
      expect(testRunQueueResponse.status).toBe(202);
      const testRunQueued = await readJson<ReplayView>(testRunQueueResponse);
      const testRunReplayId = testRunQueued.id;
      expect(testRunReplayId).not.toBe("");
      expect(testRunReplayId).not.toBe(runnerReplayId);
      expect(testRunQueued.runner_type).toBe("test-run");
      expect(testRunQueued.assertions.map((assertion) => assertion.name)).toEqual([
        ...ASSERTION_NAMES,
      ]);

      const testRunReplay = await pollReplayTerminal(
        base,
        testRunReplayId,
        sessionCookie,
      );
      expect(testRunReplay.status).toBe("passed");
      expect(testRunReplay.outcome).toBe("passed");
      expect(testRunReplay.runner_type).toBe("test-run");
      expect(testRunReplay.assertions).toHaveLength(5);
      expect(testRunReplay.assertions.every((assertion) => assertion.passed)).toBe(true);
      expect(testRunReplay.mocked_calls).toBe(2);
      expect(testRunReplay.violations).toBe(0);
      expect(fakeN8n.snapshot().testRunCreates).toBe(1);

      const detailResponse = await fetch(`${base}/api/failures/${failureId}`, {
        headers: { cookie: sessionCookie },
      });
      expect(detailResponse.status).toBe(200);
      const detail = await readJson<FailureDetailView>(detailResponse);
      expect(detail.replays).toHaveLength(2);
      expect(detail.replays.map((replay) => replay.id).sort()).toEqual(
        [runnerReplayId, testRunReplayId].sort(),
      );
      for (const replay of detail.replays) {
        expect(replay.assertions).toHaveLength(5);
        expect(replay.assertions.every((assertion) => assertion.passed)).toBe(true);
        expect(replay.outcome).toBe("passed");
      }

      const replaysListResponse = await fetch(
        `${base}/api/patches/${patchId}/replays`,
        { headers: { cookie: sessionCookie } },
      );
      expect(replaysListResponse.status).toBe(200);
      const replaysList = await readJson<ReplayListBody>(replaysListResponse);
      expect(replaysList.replays).toHaveLength(2);

      const latestPatchReplayResponse = await fetch(
        `${base}/api/patches/${patchId}/replay`,
        { headers: { cookie: sessionCookie } },
      );
      expect(latestPatchReplayResponse.status).toBe(200);
      const latestPatchReplay = await readJson<ReplayView>(latestPatchReplayResponse);
      expect([runnerReplayId, testRunReplayId]).toContain(latestPatchReplay.id);
      expect(latestPatchReplay.outcome).toBe("passed");
      expect(latestPatchReplay.mocked_calls).toBe(2);

      const logsKey = runnerReplay.logs_object_key;
      expect(typeof logsKey).toBe("string");
      const artifactId = String(logsKey).split("/").pop() ?? "";
      expect(artifactId).not.toBe("");
      const artifactResponse = await fetch(
        `${base}/api/artifacts/${encodeURIComponent(artifactId)}`,
        { headers: { cookie: sessionCookie } },
      );
      expect(artifactResponse.status).toBe(200);
      const artifact = await readJson<Record<string, unknown>>(artifactResponse);
      expect(artifact.replay_id).toBe(runnerReplayId);
      expect(artifact.outcome).toBe("passed");
      expect(artifact.mocked_calls).toBe(1);
      expect(artifact.violations).toBe(0);

      const n8nSnapshot = fakeN8n.snapshot();
      expect(n8nSnapshot.executionFetches).toBeGreaterThanOrEqual(1);
      expect(n8nSnapshot.workflowReads).toBeGreaterThanOrEqual(1);
    } finally {
      await killIfRunning(spawned);
      await fakeRunner.close();
      await fakeN8n.close();
      rmSync(artifactsDir, { recursive: true, force: true });
      rmSync(webRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
