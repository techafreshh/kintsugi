/**
 * Thin v2 API entrypoint: loads config, composes the app, and serves it.
 * Route handlers live under `src/api/`; database concerns under `src/db/`.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createApprovalService } from "./approvals/index.js";
import { ArtifactStore } from "./artifacts/store.js";
import { createAuditService } from "./audit/index.js";
import { createAuthService } from "./auth/service.js";
import {
  createCaptureEnqueuer,
  createTestFailureService,
  createWebhookCaptureService,
} from "./capture/index.js";
import { loadServerConfig } from "./config.js";
import { createLogger } from "./logging/index.js";
import { createApprovalRepository } from "./db/approval-repository.js";
import { createAuditRepository } from "./db/audit-repository.js";
import { createAuthRepository } from "./db/auth-repository.js";
import { createCaptureRepository } from "./db/capture-repository.js";
import { createDiagnosisRepository } from "./db/diagnosis-repository.js";
import { createLlmTraceRepository } from "./db/llm-trace-repository.js";
import { createPatchPlanRepository } from "./db/patch-plan-repository.js";
import { createReplayRepository } from "./db/replay-repository.js";
import { createVerifyProdRepository } from "./db/verify-prod-repository.js";
import { createReportsRepository } from "./db/report-repository.js";
import { createInstanceRepository } from "./db/instance-repository.js";
import { createFailuresRepository } from "./db/repositories/failures.js";
import { findTenantBySlug } from "./db/tenant.js";
import { createPool } from "./db/pool.js";
import { createDemoService } from "./demo/index.js";
import { createInstanceClientResolver } from "./n8n/index.js";
import { createInstanceService } from "./instances/service.js";
import { createFailureService } from "./failures/index.js";
import { createLLMPort } from "./llm/index.js";
import { createJsonArtifactReader } from "./pipeline/diagnose.js";
import { createLlmDiagnosisService } from "./pipeline/diagnose-llm.js";
import { createPatchPlanService } from "./pipeline/patch-plan.js";
import { createJobQueue } from "./queue/index.js";
import {
  createReplayEnqueuer,
  createReplayService,
} from "./replay/index.js";
import { createReportsService } from "./reports/index.js";
import { loadEncryptionConfig } from "./security/crypto.js";
import { closeServer, installShutdownHandlers } from "./shutdown.js";
import {
  createVerifyProdEnqueuer,
  createVerifyProdService,
} from "./verify-prod/index.js";
import { loadPublishPollSettings } from "./publish/index.js";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function startApi(env: NodeJS.ProcessEnv = process.env): () => Promise<void> {
  const config = loadServerConfig(env);
  const logger = createLogger({ service: "api" });
  const pool = createPool(config.databaseUrl);
  pool.on("error", () => undefined);
  const auth = createAuthService({ repository: createAuthRepository(pool) });
  const artifacts = new ArtifactStore({ env });
  const encryption = loadEncryptionConfig(env);
  const instanceRepository = createInstanceRepository(pool);
  const instances = createInstanceService({
    repository: instanceRepository,
    encryption,
  });
  const resolveInstanceClient = createInstanceClientResolver({
    repository: instanceRepository,
    encryption,
  });
  const queue = createJobQueue({
    databaseUrl: config.databaseUrl,
    env,
    onError: (error) => {
      logger.error(`kintsugi queue error: ${errorMessage(error)}`, {
        error: errorMessage(error),
      });
    },
  });
  const captureRepository = createCaptureRepository(pool);
  const capture = createWebhookCaptureService({
    authenticateHook: (input) => instances.authenticateHook(input),
    repository: captureRepository,
    artifacts,
    enqueue: createCaptureEnqueuer(queue),
    env,
  });
  const testFailure = createTestFailureService({
    instances,
    repository: captureRepository,
    artifacts,
    enqueue: createCaptureEnqueuer(queue),
  });
  const failures = createFailureService({
    repository: createFailuresRepository(pool),
  });
  const demo = createDemoService({
    findTenantBySlug: (slug) => findTenantBySlug(pool, slug),
    failures,
  });
  const diagnosis = createLlmDiagnosisService({
    repository: createDiagnosisRepository(pool),
    artifactReader: createJsonArtifactReader(artifacts),
    llm: createLLMPort(env),
    traces: createLlmTraceRepository(pool),
  });
  const patchPlanning = createPatchPlanService({
    repository: createPatchPlanRepository(pool),
    artifactReader: createJsonArtifactReader(artifacts),
  });
  const replay = createReplayService({
    repository: createReplayRepository(pool),
    artifacts: {
      store: (input) => artifacts.store(input),
    },
    artifactReader: createJsonArtifactReader(artifacts),
    enqueue: createReplayEnqueuer(queue),
  });
  const approval = createApprovalService({
    repository: createApprovalRepository(pool),
    artifacts: {
      store: (input) => artifacts.store(input),
    },
    artifactReader: createJsonArtifactReader(artifacts),
    resolveClient: resolveInstanceClient,
    enqueueVerify: createVerifyProdEnqueuer(queue),
    ...loadPublishPollSettings(env),
  });
  const verifyProd = createVerifyProdService({
    repository: createVerifyProdRepository(pool),
    resolveClient: resolveInstanceClient,
  });
  const audit = createAuditService({
    repository: createAuditRepository(pool),
  });
  const reports = createReportsService({
    repository: createReportsRepository(pool),
  });
  const app = createApp({
    auth,
    artifacts,
    instances,
    capture,
    testFailure,
    failures,
    diagnosis,
    patchPlanning,
    replay,
    approval,
    verifyProd,
    audit,
    demo,
    reports,
    publicUrl: config.publicUrl,
  });
  const server = serve({ fetch: app.fetch, port: config.port });
  void queue.start().catch((error: unknown) => {
    logger.error(`kintsugi queue start failed: ${errorMessage(error)}`, {
      error: errorMessage(error),
    });
  });
  logger.info(`kintsugi api listening on :${config.port}`, { port: config.port });
  let stopPromise: Promise<void> | null = null;
  return () => {
    if (stopPromise !== null) return stopPromise;
    stopPromise = (async () => {
      await closeServer(server);
      await queue.stop().catch(() => undefined);
      await pool.end().catch(() => undefined);
    })();
    return stopPromise;
  };
}

/** Direct-execution guard that survives bin symlinks (mirrors `src/cli.ts`). */
function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  const logger = createLogger({ service: "api" });
  const stop = startApi();
  installShutdownHandlers(
    { close: stop },
    {
      onSignal: (signal) => logger.info(`kintsugi api stopping (${signal})`),
      onError: (error) => {
        logger.error(`kintsugi api shutdown failed: ${errorMessage(error)}`, {
          error: errorMessage(error),
        });
      },
    },
  );
}
