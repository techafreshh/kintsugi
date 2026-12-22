/**
 * Reusable v2 API dependency graph (issue #339): extracted from `main.ts` so
 * the standalone API entrypoint and the unified receiver runtime compose the
 * exact same Postgres-backed services over an injected env/logger.
 */
import type { Pool as PgPool } from "pg";
import type { CreateAppOptions } from "../app.js";
import { createApprovalService } from "../approvals/index.js";
import { ArtifactStore } from "../artifacts/store.js";
import { createAuditService } from "../audit/index.js";
import { createRegistrationService } from "../auth/registration.js";
import { createAuthService } from "../auth/service.js";
import {
  createCaptureEnqueuer,
  createTestFailureService,
  createWebhookCaptureService,
} from "../capture/index.js";
import { loadServerConfig } from "../config.js";
import { createApprovalRepository } from "../db/approval-repository.js";
import { createAuditRepository } from "../db/audit-repository.js";
import { createAuthRepository } from "../db/auth-repository.js";
import { createCaptureRepository } from "../db/capture-repository.js";
import { createDiagnosisRepository } from "../db/diagnosis-repository.js";
import { createInstanceRepository } from "../db/instance-repository.js";
import { createLlmTraceRepository } from "../db/llm-trace-repository.js";
import { createPatchPlanRepository } from "../db/patch-plan-repository.js";
import { createOverviewRepository } from "../db/overview-repository.js";
import { createPool } from "../db/pool.js";
import { createRecurrenceLinker } from "../db/recurrence-repository.js";
import { createRegistrationRepository } from "../db/registration-repository.js";
import { createReplayRepository } from "../db/replay-repository.js";
import { createReportsRepository } from "../db/report-repository.js";
import { createFailuresRepository } from "../db/repositories/failures.js";
import { findTenantBySlug } from "../db/tenant.js";
import { createVerifyProdRepository } from "../db/verify-prod-repository.js";
import { createDemoService } from "../demo/index.js";
import { createFailureService } from "../failures/index.js";
import { createInstanceService } from "../instances/service.js";
import type { Logger } from "../logging/index.js";
import { createLLMPort } from "../llm/index.js";
import { createInstanceClientResolver } from "../n8n/index.js";
import {
  createJsonArtifactReader,
  createLlmDiagnosisService,
  createPatchPlanService,
  type DiagnosisService,
  type PatchPlanService,
} from "../pipeline/index.js";
import { loadPublishPollSettings } from "../publish/index.js";
import { createJobQueue, type JobQueue } from "../queue/index.js";
import {
  createReplayEnqueuer,
  createReplayService,
} from "../replay/index.js";
import { createReportsService } from "../reports/index.js";
import { createOverviewService } from "../overview/index.js";
import { loadEncryptionConfig } from "../security/crypto.js";
import {
  createSpanLogEmitter,
  createTelemetry,
  type Telemetry,
} from "../tracing/index.js";
import {
  createVerifyProdEnqueuer,
  createVerifyProdService,
} from "../verify-prod/index.js";

export interface ComposeApiDependenciesOptions {
  env?: NodeJS.ProcessEnv;
  logger: Logger;
}

export interface ComposedApiDependencies {
  appOptions: CreateAppOptions;
  queue: JobQueue;
  pool: PgPool;
  telemetry: Telemetry;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function composeApiDependencies(
  options: ComposeApiDependenciesOptions,
): ComposedApiDependencies {
  const env = options.env ?? process.env;
  const logger = options.logger;
  const config = loadServerConfig(env);
  const telemetry = createTelemetry({
    env,
    serviceName: "api",
    onSpan: createSpanLogEmitter(logger),
  });
  const pool = createPool(config.databaseUrl);
  pool.on("error", () => undefined);
  const auth = createAuthService({ repository: createAuthRepository(pool) });
  const registration = createRegistrationService({
    repository: createRegistrationRepository(pool),
  });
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
  const linkRecurrence = createRecurrenceLinker(pool);
  const capture = createWebhookCaptureService({
    authenticateHook: (input) => instances.authenticateHook(input),
    repository: captureRepository,
    artifacts,
    enqueue: createCaptureEnqueuer(queue),
    linkRecurrence,
    env,
  });
  const testFailure = createTestFailureService({
    instances,
    repository: captureRepository,
    artifacts,
    enqueue: createCaptureEnqueuer(queue),
    linkRecurrence,
  });
  const failures = createFailureService({
    repository: createFailuresRepository(pool),
  });
  const demo = createDemoService({
    findTenantBySlug: (slug) => findTenantBySlug(pool, slug),
    failures,
  });
  const artifactReader = createJsonArtifactReader(artifacts);
  const diagnosis: DiagnosisService = createLlmDiagnosisService({
    repository: createDiagnosisRepository(pool),
    artifactReader,
    llm: createLLMPort(env),
    traces: createLlmTraceRepository(pool),
  });
  const patchPlanning: PatchPlanService = createPatchPlanService({
    repository: createPatchPlanRepository(pool),
    artifactReader,
  });
  const artifactStore = {
    store: (input: Parameters<ArtifactStore["store"]>[0]) => artifacts.store(input),
  };
  const replay = createReplayService({
    repository: createReplayRepository(pool),
    artifacts: artifactStore,
    artifactReader,
    enqueue: createReplayEnqueuer(queue),
  });
  const approval = createApprovalService({
    repository: createApprovalRepository(pool),
    artifacts: artifactStore,
    artifactReader,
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
  const overview = createOverviewService({
    repository: createOverviewRepository(pool),
  });
  return {
    appOptions: {
      auth,
      registration,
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
      overview,
      logger,
      telemetry,
      publicUrl: config.publicUrl,
    },
    queue,
    pool,
    telemetry,
  };
}
