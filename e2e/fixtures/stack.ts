/**
 * Composes the full issue #112 E2E stack: preflight build artifacts, isolated
 * temp Postgres database, loopback fake n8n + runner HTTP servers, the real
 * built v2 API and worker processes, the standalone static-export server, and
 * the loopback gateway origin. Returns immutable state for specs plus an
 * idempotent best-effort stop that tears everything down and drops the temp DB.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createE2eDatabase, type E2eDatabase } from "./database.js";
import { startFakeN8n, type FakeN8n } from "./fake-n8n.js";
import { startFakeRunner, type FakeRunner } from "./fake-runner.js";
import {
  FAILURE_EXECUTION_ID,
  FOLLOWUP_EXECUTION_ID,
  INSTANCE_API_KEY,
  INSTANCE_LABEL,
  N8N_API_KEY,
  OWNER_EMAIL,
  OWNER_PASSWORD,
  RUNNER_TOKEN_SECRET,
  WORKFLOW_ID,
  EXPECTED_FAILURE_CLASS,
  EXPECTED_PATCH_OP,
  EXPECTED_PATCH_STATUS,
  EXPECTED_VERIFIED_STATUS,
} from "./fixture-data.js";
import { startGateway, type Gateway } from "./gateway.js";
import {
  freePort,
  REPO_ROOT,
  spawnService,
  stopProcess,
  waitForHttpOk,
  waitForLog,
  type ManagedProcess,
} from "./processes.js";
import type { E2eState } from "./state.js";

const E2E_ENCRYPTION_KEY = "0123456789abcdef".repeat(4);
const REQUIRED_BUILD_FILES = [
  "apps/server/dist/main.js",
  "apps/server/dist/worker/main.js",
  "apps/server/dist/db/migrate-cli.js",
  "apps/server/dist/demo/seed-cli.js",
  "apps/server/dist/auth/password.js",
  "apps/web/scripts/serve-export.mjs",
  "apps/web/out/index.html",
] as const;

export interface E2eStack {
  state: E2eState;
  stop: () => Promise<void>;
}

async function cleanup(
  label: string,
  action: () => Promise<void> | void,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    console.error(
      `[e2e cleanup] ${label}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function startE2eStack(): Promise<E2eStack> {
  const missing = REQUIRED_BUILD_FILES.filter(
    (relative) => !existsSync(join(REPO_ROOT, relative)),
  );
  if (missing.length > 0) {
    throw new Error(
      `E2E requires built artifacts; missing: ${missing.join(", ")}. ` +
        "Run `npm run build` first (`npm run e2e` does this automatically).",
    );
  }

  let db: E2eDatabase | null = null;
  let fakeN8n: FakeN8n | null = null;
  let fakeRunner: FakeRunner | null = null;
  let webProcess: ManagedProcess | null = null;
  let apiProcess: ManagedProcess | null = null;
  let workerProcess: ManagedProcess | null = null;
  let gateway: Gateway | null = null;
  let tempRoot: string | null = null;
  let stopped: Promise<void> | null = null;

  const stop = (): Promise<void> => {
    if (stopped === null) {
      stopped = (async () => {
        if (gateway !== null) await cleanup("close gateway", () => gateway!.close());
        if (workerProcess !== null) {
          await cleanup("stop worker", () => stopProcess(workerProcess!));
        }
        if (apiProcess !== null) {
          await cleanup("stop api", () => stopProcess(apiProcess!));
        }
        if (webProcess !== null) {
          await cleanup("stop web export", () => stopProcess(webProcess!));
        }
        if (fakeN8n !== null) await cleanup("close fake n8n", () => fakeN8n!.close());
        if (fakeRunner !== null) {
          await cleanup("close fake runner", () => fakeRunner!.close());
        }
        if (db !== null) await cleanup("drop temp database", () => db!.drop());
        if (tempRoot !== null) {
          await cleanup("remove temp directory", () => {
            rmSync(tempRoot!, { recursive: true, force: true });
          });
        }
      })();
    }
    return stopped;
  };

  try {
    tempRoot = mkdtempSync(join(tmpdir(), "kintsugi-e2e-"));
    const artifactsDir = join(tempRoot, "artifacts");
    mkdirSync(artifactsDir, { recursive: true });
    const screenshotDir = join(REPO_ROOT, "e2e", "artifacts", "screenshots");
    mkdirSync(screenshotDir, { recursive: true });
    const suffix = randomUUID().replace(/-/g, "").slice(0, 10);

    db = await createE2eDatabase({ suffix });
    fakeN8n = await startFakeN8n({ apiKey: N8N_API_KEY });
    fakeRunner = await startFakeRunner({ secret: RUNNER_TOKEN_SECRET });

    const apiPort = await freePort();
    const webPort = await freePort();
    const webUrl = `http://127.0.0.1:${webPort}`;
    const apiUrl = `http://127.0.0.1:${apiPort}`;

    webProcess = spawnService(
      "web export",
      ["apps/web/scripts/serve-export.mjs"],
      {
        env: {
          PORT: String(webPort),
          KINTSUGI_WEB_EXPORT_DIR: join(REPO_ROOT, "apps/web/out"),
        },
      },
    );
    await waitForHttpOk(`${webUrl}/login/`, {
      label: "web export",
      alive: () => webProcess!.isRunning(),
      logs: () => webProcess!.logs(),
    });

    const commonEnv: NodeJS.ProcessEnv = {
      DATABASE_URL: db.url,
      KINTSUGI_ARTIFACTS_DIR: artifactsDir,
      KINTSUGI_ENCRYPTION_KEY: E2E_ENCRYPTION_KEY,
      KINTSUGI_ENCRYPTION_KEY_ID: "e2e-key",
      KINTSUGI_MOCK_LLM: "valid",
      KINTSUGI_RUNNER_URL: fakeRunner.url,
      KINTSUGI_RUNNER_TOKEN_SECRET: RUNNER_TOKEN_SECRET,
      KINTSUGI_RUNNER_TOKEN_TTL_SECONDS: "300",
      KINTSUGI_PUBLISH_POLL_INTERVAL_MS: "25",
      KINTSUGI_PUBLISH_POLL_TIMEOUT_MS: "2000",
      KINTSUGI_VERIFY_PROD_POLL_INTERVAL_SECONDS: "1",
      LLM_PROVIDER: "",
      OPENROUTER_API_KEY: "",
      DEEPSEEK_API_KEY: "",
      TINYFISH_API_KEY: "",
      N8N_BASE_URL: "",
      N8N_API_KEY: "",
      TELEGRAM_BOT_TOKEN: "",
      TELEGRAM_CHAT_ID: "",
      TELEGRAM_NOTIFIER_ENABLED: "false",
    };

    apiProcess = spawnService("api", ["apps/server/dist/main.js"], {
      env: { ...commonEnv, PORT: String(apiPort) },
    });
    await waitForHttpOk(`${apiUrl}/healthz`, {
      label: "v2 API health",
      alive: () => apiProcess!.isRunning(),
      logs: () => apiProcess!.logs(),
    });

    workerProcess = spawnService("worker", ["apps/server/dist/worker/main.js"], {
      env: commonEnv,
    });
    await waitForLog(workerProcess, /kintsugi worker ready/, 30_000);

    gateway = await startGateway({ apiPort, webPort });
    await waitForHttpOk(`${gateway.url}/healthz`, {
      label: "loopback gateway",
      timeoutMs: 10_000,
    });

    const baseUrl = gateway.url;
    const state: E2eState = {
      baseUrl,
      gatewayOrigin: new URL(baseUrl).origin,
      apiUrl,
      webUrl,
      fakeN8nUrl: fakeN8n.url,
      fakeRunnerUrl: fakeRunner.url,
      fakeN8nStateUrl: fakeN8n.stateUrl,
      fakeRunnerStateUrl: fakeRunner.stateUrl,
      login: {
        email: OWNER_EMAIL,
        password: OWNER_PASSWORD,
        tenantSlug: db.slug,
        tenantId: db.tenantId,
        userId: db.userId,
      },
      instance: {
        label: INSTANCE_LABEL,
        baseUrl: fakeN8n.url,
        apiKey: INSTANCE_API_KEY,
      },
      expected: {
        failureExecutionId: FAILURE_EXECUTION_ID,
        followupExecutionId: FOLLOWUP_EXECUTION_ID,
        workflowId: WORKFLOW_ID,
        failureClass: EXPECTED_FAILURE_CLASS,
        patchOp: EXPECTED_PATCH_OP,
        patchStatus: EXPECTED_PATCH_STATUS,
        verifiedStatus: EXPECTED_VERIFIED_STATUS,
      },
      screenshotDir,
      artifactsDir,
      databaseName: db.name,
    };
    return { state, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
