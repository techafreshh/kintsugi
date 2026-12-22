import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startFakeN8n } from "../apps/server/test/reliability/support/fake-n8n.js";
import {
  buildReceiverEnv,
  freePort,
  killIfRunning,
  sleep,
  spawnReceiver,
  waitForHealthy,
} from "./support/spawned-runtime.js";

/**
 * Issue #414 black-box contract: with KINTSUGI_RUNNER_URL and the token
 * secret blank, the default runner replay strategy executes a normal
 * (triggerless) workflow through the embedded local backend, persists a
 * passing five-assertion report, and unblocks approval/publish while
 * test-run still refuses the workflow with evaluation_trigger_missing.
 */

const WORKFLOW_ID = "wf-replay-default-set";
const ASSERTION_NAMES = [
  "failing_node_succeeds",
  "zero_live_outbound_calls",
  "expected_downstream_call_counts",
  "output_shape",
  "timeout",
] as const;

function setWorkflowFixture(): Record<string, unknown> {
  return {
    id: WORKFLOW_ID,
    name: "Replay Default Set Mapping",
    active: true,
    versionId: "v1",
    activeVersionId: "v1",
    versionCounter: 1,
    nodes: [
      {
        id: "node-webhook",
        name: "Webhook",
        type: "n8n-nodes-base.webhook",
        typeVersion: 2,
        position: [0, 0],
        parameters: { path: "contact", httpMethod: "POST" },
      },
      {
        id: "node-map",
        name: "Map",
        type: "n8n-nodes-base.set",
        typeVersion: 3.4,
        position: [220, 0],
        parameters: {
          assignments: {
            assignments: [
              {
                id: "email",
                name: "email",
                value: "={{ $json.old_email }}",
                type: "string",
              },
            ],
          },
        },
      },
    ],
    connections: {
      Webhook: {
        main: [[{ node: "Map", type: "main", index: 0 }]],
      },
    },
    settings: {},
  };
}

function setExecutionFixture(): Record<string, unknown> {
  return {
    status: "error",
    mode: "trigger",
    finished: true,
    startedAt: "2026-01-01T00:00:00.000Z",
    stoppedAt: "2026-01-01T00:00:01.000Z",
    data: {
      resultData: {
        lastNodeExecuted: "Map",
        error: { message: "Request failed with status code 422" },
        runData: {
          Map: [
            {
              executionStatus: "error",
              error: { message: "Request failed with status code 422" },
              data: {
                main: [
                  [
                    {
                      json: {
                        statusCode: 422,
                        email: "ada@example.test",
                        invoiceId: "inv-1",
                        body: {
                          error: "Unprocessable Entity",
                          detail: "field email is required",
                        },
                      },
                    },
                  ],
                ],
              },
            },
          ],
        },
      },
    },
    credentials: { shared: { id: "exec-cred" } },
  };
}

interface ReplayView {
  id: string;
  status: string;
  runner_type: string;
  outcome: string | null;
  assertions: Array<{ name: string; passed: boolean }>;
  mocked_calls: number;
  violations: number;
  logs_object_key: string | null;
}

interface FailureDetailView {
  status: string;
  diagnosis: { failure_class?: string | null; rule_hits?: string[] } | null;
  patches: Array<{ id: string; status: string }>;
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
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
  throw new Error(`replay ${replayId} did not finish: ${JSON.stringify(last)}`);
}

describe("default runner replay strategy without a configured runner URL", () => {
  it("replays a normal Set-node workflow locally, blocks test-run, and approves publication", async () => {
    const port = await freePort();
    const pgPort = await freePort();
    const artifactsDir = mkdtempSync(join(tmpdir(), "kintsugi-replay-default-artifacts-"));
    const webRoot = mkdtempSync(join(tmpdir(), "kintsugi-replay-default-web-"));
    const apiKey = ["replay-default", "-n8n-", "api-key"].join("");
    const fakeN8n = await startFakeN8n({
      apiKey,
      workflowId: WORKFLOW_ID,
      workflow: setWorkflowFixture(),
      execution: setExecutionFixture(),
    });
    const spawned = spawnReceiver(
      buildReceiverEnv({
        port,
        pgPort,
        artifactsDir,
        webRoot,
        overrides: {
          KINTSUGI_SEED_DEMO: "0",
          KINTSUGI_RUNNER_URL: "",
          KINTSUGI_RUNNER_TOKEN_SECRET: "",
        },
      }),
    );
    const base = `http://127.0.0.1:${port}`;
    try {
      await waitForHealthy(spawned, port);

      const registerResponse = await fetch(`${base}/api/auth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "replay-default@example.test",
          password: "replay-default-password",
          tenant_name: "Replay Default",
          tenant_slug: "replay-default",
        }),
      });
      expect(registerResponse.status).toBe(201);
      const setCookie = registerResponse.headers.get("set-cookie") ?? "";
      const tokenMatch = /kintsugi_session=([^;]+)/.exec(setCookie);
      const sessionCookie = `kintsugi_session=${tokenMatch?.[1] ?? ""}`;

      const createResponse = await fetch(`${base}/api/instances`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie,
        },
        body: JSON.stringify({
          label: "Replay Default n8n",
          base_url: fakeN8n.url,
          api_key: apiKey,
        }),
      });
      expect(createResponse.status).toBe(201);
      const created = await readJson<{
        webhook_token: string;
        webhook_secret: string;
      }>(createResponse);

      const hookResponse = await fetch(`${base}/hooks/${created.webhook_token}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-kintsugi-secret": created.webhook_secret,
        },
        body: JSON.stringify({
          execution_id: "exec-replay-default-422",
          workflow_id: WORKFLOW_ID,
          workflow: { id: WORKFLOW_ID },
          error: { message: "Request failed with status code 422" },
          error_message: "Request failed with status code 422",
          email: "ada@example.test",
          invoiceId: "inv-1",
        }),
      });
      expect(hookResponse.status).toBe(200);
      const hookAck = await readJson<{ ok: boolean; failure_id: string; created: boolean }>(
        hookResponse,
      );
      expect(hookAck.ok).toBe(true);
      expect(hookAck.created).toBe(true);
      expect(hookAck.failure_id).not.toBe("");

      const detailReady = await pollFailureReady(base, hookAck.failure_id, sessionCookie);
      expect(detailReady.diagnosis?.failure_class).toBe("field_mapping_or_schema");
      expect(detailReady.diagnosis?.rule_hits).toContain("http_422");
      const patch = detailReady.patches[detailReady.patches.length - 1];
      expect(patch).toBeDefined();
      expect(patch?.status).toBe("patch_ready");
      const patchId = String(patch?.id);

      const queueResponse = await fetch(`${base}/api/patches/${patchId}/replay`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie,
        },
        body: JSON.stringify({}),
      });
      expect(queueResponse.status).toBe(202);
      const queued = await readJson<ReplayView>(queueResponse);
      expect(queued.runner_type).toBe("runner");
      expect(queued.status).toBe("queued");
      expect(queued.assertions.map((assertion) => assertion.name)).toEqual([
        ...ASSERTION_NAMES,
      ]);

      const replay = await pollReplayTerminal(base, queued.id, sessionCookie);
      expect(replay.status).toBe("passed");
      expect(replay.outcome).toBe("passed");
      expect(replay.runner_type).toBe("runner");
      expect(replay.assertions).toHaveLength(5);
      expect(replay.assertions.map((assertion) => assertion.name)).toEqual([
        ...ASSERTION_NAMES,
      ]);
      expect(replay.assertions.every((assertion) => assertion.passed)).toBe(true);
      expect(replay.violations).toBe(0);
      expect(typeof replay.logs_object_key).toBe("string");
      expect(replay.logs_object_key).not.toBe("");

      const testRunResponse = await fetch(`${base}/api/patches/${patchId}/replay`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie,
        },
        body: JSON.stringify({ strategy: "test-run" }),
      });
      expect(testRunResponse.status).toBe(409);
      expect(await testRunResponse.json()).toMatchObject({
        error: "evaluation_trigger_missing",
      });

      const approveResponse = await fetch(`${base}/api/patches/${patchId}/approve`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie,
        },
        body: JSON.stringify({}),
      });
      expect(approveResponse.status).toBe(200);
      const approved = await readJson<Record<string, unknown>>(approveResponse);
      expect(approved).toMatchObject({
        ok: true,
        status: "published",
        patch_status: "published",
      });
      expect(fakeN8n.snapshot().effectivePublishes).toBe(1);
    } finally {
      await killIfRunning(spawned);
      await fakeN8n.close();
      rmSync(artifactsDir, { recursive: true, force: true });
      rmSync(webRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
