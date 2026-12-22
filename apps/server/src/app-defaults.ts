/**
 * Lazy default construction of the DB-backed API services and the shared
 * encryption config resolver used by `createApp` when callers omit injected
 * dependencies. Distinct from the eager unified graph in `runtime/compose.ts`.
 */
import {
  createApprovalService,
  type ApprovalService,
} from "./approvals/index.js";
import { ArtifactStore } from "./artifacts/store.js";
import { createAuditService, type AuditService } from "./audit/index.js";
import {
  createRegistrationService,
  type RegistrationService,
} from "./auth/registration.js";
import { createAuthService, type AuthService } from "./auth/service.js";
import {
  createCaptureEnqueuer,
  createTestFailureService,
  createWebhookCaptureService,
  loadHookCaptureSettings,
  type TestFailureService,
  type WebhookCaptureService,
} from "./capture/index.js";
import { loadServerConfig } from "./config.js";
import { createApprovalRepository } from "./db/approval-repository.js";
import { createAuditRepository } from "./db/audit-repository.js";
import { createAuthRepository } from "./db/auth-repository.js";
import { createCaptureRepository } from "./db/capture-repository.js";
import { createDiagnosisRepository } from "./db/diagnosis-repository.js";
import { createInstanceRepository } from "./db/instance-repository.js";
import { createLlmTraceRepository } from "./db/llm-trace-repository.js";
import { createOverviewRepository } from "./db/overview-repository.js";
import { createPatchPlanRepository } from "./db/patch-plan-repository.js";
import { createPool } from "./db/pool.js";
import { createRecurrenceLinker } from "./db/recurrence-repository.js";
import { createRegistrationRepository } from "./db/registration-repository.js";
import { createReplayRepository } from "./db/replay-repository.js";
import { createReportsRepository } from "./db/report-repository.js";
import { createFailuresRepository } from "./db/repositories/failures.js";
import { findTenantBySlug } from "./db/tenant.js";
import { createVerifyProdRepository } from "./db/verify-prod-repository.js";
import { createDemoService, type DemoService } from "./demo/index.js";
import {
  createFailureService,
  type FailureService,
} from "./failures/index.js";
import {
  createInstanceService,
  type InstanceService,
} from "./instances/service.js";
import { createLLMPort } from "./llm/index.js";
import { createInstanceClientResolver } from "./n8n/index.js";
import {
  createOverviewService,
  type OverviewService,
} from "./overview/index.js";
import {
  createJsonArtifactReader,
  type DiagnosisService,
} from "./pipeline/diagnose.js";
import { createLlmDiagnosisService } from "./pipeline/diagnose-llm.js";
import {
  createPatchPlanService,
  type PatchPlanService,
} from "./pipeline/patch-plan.js";
import { loadPublishPollSettings } from "./publish/index.js";
import { createJobQueue } from "./queue/job-queue.js";
import {
  createReplayEnqueuer,
  createReplayService,
  type ReplayService,
} from "./replay/index.js";
import {
  createReportsService,
  type ReportsService,
} from "./reports/index.js";
import {
  loadEncryptionConfig,
  type EncryptionConfig,
} from "./security/crypto.js";
import {
  createVerifyProdEnqueuer,
  createVerifyProdService,
  type VerifyProdService,
} from "./verify-prod/index.js";

/** Memoizes one encryption config per `createApp` call across default services. */
export function createLazyEncryptionConfig(): () => EncryptionConfig {
  let sharedEncryption: EncryptionConfig | null = null;
  return () => {
    if (sharedEncryption === null) sharedEncryption = loadEncryptionConfig();
    return sharedEncryption;
  };
}

export function createDefaultAuthService(): AuthService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createAuthService({ repository: createAuthRepository(pool) });
}

export function createDefaultRegistrationService(): RegistrationService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createRegistrationService({
    repository: createRegistrationRepository(pool),
  });
}

export function createDefaultInstanceService(
  encryption: EncryptionConfig,
): InstanceService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createInstanceService({
    repository: createInstanceRepository(pool),
    encryption,
  });
}

export function createDefaultFailureService(): FailureService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createFailureService({ repository: createFailuresRepository(pool) });
}

export function createDefaultDemoService(failures: FailureService): DemoService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createDemoService({
    findTenantBySlug: (slug) => findTenantBySlug(pool, slug),
    failures,
  });
}

export function createDefaultAuditService(): AuditService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createAuditService({ repository: createAuditRepository(pool) });
}

export function createDefaultReportsService(): ReportsService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createReportsService({ repository: createReportsRepository(pool) });
}

export function createDefaultOverviewService(): OverviewService {
  const pool = createPool(loadServerConfig().databaseUrl);
  pool.on("error", () => undefined);
  return createOverviewService({ repository: createOverviewRepository(pool) });
}

export function createDefaultDiagnosisService(
  artifacts: ArtifactStore,
): DiagnosisService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createLlmDiagnosisService({
    repository: createDiagnosisRepository(pool),
    artifactReader: createJsonArtifactReader(artifacts),
    llm: createLLMPort(process.env),
    traces: createLlmTraceRepository(pool),
  });
}

export function createDefaultPatchPlanningService(
  artifacts: ArtifactStore,
): PatchPlanService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createPatchPlanService({
    repository: createPatchPlanRepository(pool),
    artifactReader: createJsonArtifactReader(artifacts),
  });
}

export function createDefaultReplayService(
  artifacts: ArtifactStore,
): ReplayService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  const queue = createJobQueue({ databaseUrl });
  return createReplayService({
    repository: createReplayRepository(pool),
    artifacts: {
      store: (input) => artifacts.store(input),
    },
    artifactReader: createJsonArtifactReader(artifacts),
    enqueue: createReplayEnqueuer(queue),
  });
}

export function createDefaultCaptureService(
  instances: InstanceService,
  artifacts: ArtifactStore,
): WebhookCaptureService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  const queue = createJobQueue({ databaseUrl });
  return createWebhookCaptureService({
    authenticateHook: (input) => instances.authenticateHook(input),
    repository: createCaptureRepository(pool),
    artifacts,
    enqueue: createCaptureEnqueuer(queue),
    linkRecurrence: createRecurrenceLinker(pool),
    settings: loadHookCaptureSettings(),
  });
}

export function createDefaultTestFailureService(
  instances: InstanceService,
  artifacts: ArtifactStore,
): TestFailureService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  const queue = createJobQueue({ databaseUrl });
  return createTestFailureService({
    instances,
    repository: createCaptureRepository(pool),
    artifacts,
    enqueue: createCaptureEnqueuer(queue),
    linkRecurrence: createRecurrenceLinker(pool),
  });
}

export function createDefaultApprovalService(
  artifacts: ArtifactStore,
  encryption: EncryptionConfig,
): ApprovalService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  const queue = createJobQueue({ databaseUrl });
  const instances = createInstanceRepository(pool);
  return createApprovalService({
    repository: createApprovalRepository(pool),
    artifacts: {
      store: (input) => artifacts.store(input),
    },
    artifactReader: createJsonArtifactReader(artifacts),
    resolveClient: createInstanceClientResolver({
      repository: instances,
      encryption,
    }),
    enqueueVerify: createVerifyProdEnqueuer(queue),
    ...loadPublishPollSettings(),
  });
}

export function createDefaultVerifyProdService(
  encryption: EncryptionConfig,
): VerifyProdService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createVerifyProdService({
    repository: createVerifyProdRepository(pool),
    resolveClient: createInstanceClientResolver({
      repository: createInstanceRepository(pool),
      encryption,
    }),
  });
}
