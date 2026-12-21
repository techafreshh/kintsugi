/**
 * Shared stack composition for issue #115 reliability tests: isolated temp
 * Postgres with migrations, loopback fake n8n, tenant + owner-scoped instance
 * with encrypted credentials, temp artifact volume, a test-process durable
 * queue sharing worker runtime settings, and a minimal hook route app.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { ArtifactStore } from "../../../src/artifacts/index.js";
import {
  createCaptureEnqueuer,
  createWebhookCaptureService,
} from "../../../src/capture/index.js";
import { registerHookRoutes } from "../../../src/api/hooks.js";
import type { AppEnv } from "../../../src/api/types.js";
import { createCaptureRepository } from "../../../src/db/capture-repository.js";
import { createInstanceRepository } from "../../../src/db/instance-repository.js";
import { createTenant } from "../../../src/db/tenant.js";
import { createInstanceService } from "../../../src/instances/index.js";
import {
  createJobQueue,
  loadQueueRuntimeSettings,
  loadQueueSettings,
  type JobQueue,
} from "../../../src/queue/index.js";
import {
  loadEncryptionConfig,
  type EncryptionConfig,
} from "../../../src/security/crypto.js";
import { createTempDatabase, type TempDatabase } from "./database.js";
import { startFakeN8n, type FakeN8n } from "./fake-n8n.js";
import { buildReliabilityWorkerEnv } from "./worker-process.js";

export const RELIABILITY_API_KEY = "reliability-n8n-api-key";
export const RELIABILITY_ENCRYPTION_KEY = "e".repeat(64);
export const RELIABILITY_ENCRYPTION_KEY_ID = "reliability-kid";

export interface ReliabilityStackOptions {
  prefix: string;
  baseDatabaseUrl?: string;
  publishDelayMs?: number;
}

export interface ReliabilityStack {
  readonly suffix: string;
  readonly database: TempDatabase;
  readonly adminPool: TempDatabase["adminPool"];
  readonly appPool: TempDatabase["appPool"];
  readonly tenantId: string;
  readonly instanceId: string;
  readonly webhookToken: string;
  readonly webhookSecret: string;
  readonly artifactsRoot: string;
  readonly artifacts: ArtifactStore;
  readonly fakeN8n: FakeN8n;
  readonly encryption: EncryptionConfig;
  readonly queue: JobQueue;
  readonly workerEnv: NodeJS.ProcessEnv;
  postHook(body: string): Promise<Response>;
  cleanup(): Promise<void>;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor<T>(
  probe: () => Promise<T | null | undefined>,
  label = "condition",
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  for (;;) {
    try {
      const value = await probe();
      if (value !== null && value !== undefined) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      const detail =
        lastError instanceof Error
          ? `: ${lastError.message}`
          : "";
      throw new Error(`timed out after ${timeoutMs}ms waiting for ${label}${detail}`);
    }
    await sleep(100);
  }
}

export async function startReliabilityStack(
  options: ReliabilityStackOptions,
): Promise<ReliabilityStack> {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
  const database = await createTempDatabase(
    options.prefix,
    options.baseDatabaseUrl,
  );
  let fakeN8n: FakeN8n | null = null;
  let queue: JobQueue | null = null;
  let artifactsRoot = "";
  try {
    const tenant = await createTenant(database.adminPool, {
      name: "Reliability Test Tenant",
      slug: `reliability-${options.prefix}-${suffix}`,
    });
    const encryption = loadEncryptionConfig({
      KINTSUGI_ENCRYPTION_KEY: RELIABILITY_ENCRYPTION_KEY,
      KINTSUGI_ENCRYPTION_KEY_ID: RELIABILITY_ENCRYPTION_KEY_ID,
    });
    artifactsRoot = mkdtempSync(
      join(tmpdir(), `kintsugi-reliability-${options.prefix}-`),
    );
    const artifacts = new ArtifactStore({ root: artifactsRoot });
    fakeN8n = await startFakeN8n({
      apiKey: RELIABILITY_API_KEY,
      ...(options.publishDelayMs === undefined
        ? {}
        : { publishDelayMs: options.publishDelayMs }),
    });
    const instances = createInstanceService({
      repository: createInstanceRepository(database.appPool),
      encryption,
      probe: async () => ({
        ok: true,
        deploymentType: "self_hosted",
        scopes: ["workflow:read", "workflow:write", "execution:read"],
        httpStatus: 200,
      }),
    });
    const instance = await instances.create({
      tenantId: tenant.id,
      label: "Reliability Instance",
      baseUrl: fakeN8n.url,
      apiKey: RELIABILITY_API_KEY,
    });
    const workerEnv = buildReliabilityWorkerEnv({
      databaseUrl: database.url,
      artifactsDir: artifactsRoot,
      encryptionKey: RELIABILITY_ENCRYPTION_KEY,
      encryptionKeyId: RELIABILITY_ENCRYPTION_KEY_ID,
    });
    const testQueue = createJobQueue({
      databaseUrl: database.url,
      settings: loadQueueSettings(workerEnv),
      runtime: loadQueueRuntimeSettings(workerEnv),
      env: workerEnv,
    });
    queue = testQueue;
    await testQueue.start({ attempts: 5 });

    const capture = createWebhookCaptureService({
      authenticateHook: (input) => instances.authenticateHook(input),
      repository: createCaptureRepository(database.appPool),
      artifacts,
      enqueue: createCaptureEnqueuer(testQueue),
    });
    const app = new Hono<AppEnv>();
    registerHookRoutes(app, capture);
    const webhookToken = instance.webhookToken;
    const webhookSecret = instance.webhookSecret;
    const stackFake = fakeN8n;
    let cleanupPromise: Promise<void> | null = null;

    const cleanup = (): Promise<void> => {
      if (cleanupPromise === null) {
        cleanupPromise = (async () => {
          await testQueue.stop().catch(() => undefined);
          await stackFake.close().catch(() => undefined);
          await database.drop().catch(() => undefined);
          if (artifactsRoot !== "") {
            rmSync(artifactsRoot, { recursive: true, force: true });
          }
        })();
      }
      return cleanupPromise;
    };

    return {
      suffix,
      database,
      adminPool: database.adminPool,
      appPool: database.appPool,
      tenantId: tenant.id,
      instanceId: instance.instance.id,
      webhookToken,
      webhookSecret,
      artifactsRoot,
      artifacts,
      fakeN8n: stackFake,
      encryption,
      queue: testQueue,
      workerEnv,
      postHook(body: string): Promise<Response> {
        return Promise.resolve(
          app.request(`/hooks/${webhookToken}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-kintsugi-secret": webhookSecret,
            },
            body,
          }),
        );
      },
      cleanup,
    };
  } catch (error) {
    if (queue !== null) await queue.stop().catch(() => undefined);
    if (fakeN8n !== null) await fakeN8n.close().catch(() => undefined);
    await database.drop().catch(() => undefined);
    if (artifactsRoot !== "") {
      rmSync(artifactsRoot, { recursive: true, force: true });
    }
    throw error;
  }
}
