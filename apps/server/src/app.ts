import { Hono } from "hono";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";
import { registerAccountRoutes } from "./api/accounts.js";
import { registerApprovalRoutes } from "./api/approvals.js";
import { registerArtifactRoutes } from "./api/artifacts.js";
import { registerAuditRoutes } from "./api/audit.js";
import { registerAuthRoutes } from "./api/auth.js";
import { createAuthMiddleware } from "./api/auth-middleware.js";
import { registerDemoRoutes } from "./api/demo.js";
import { registerFailureRoutes } from "./api/failures.js";
import { registerHealthRoute } from "./api/health.js";
import { registerHookRoutes } from "./api/hooks.js";
import { registerInstanceRoutes } from "./api/instances.js";
import { registerMetrics } from "./api/metrics.js";
import { registerOverviewRoutes } from "./api/overview.js";
import { registerPatchRoutes } from "./api/patches.js";
import { registerReplayRoutes } from "./api/replays.js";
import { registerReportRoutes } from "./api/reports.js";
import { registerSettingsRoutes } from "./api/settings.js";
import { registerVerifyProdRoutes } from "./api/verify-prod.js";
import type { AppEnv } from "./api/types.js";
import {
  createApprovalService,
  type ApprovalService,
} from "./approvals/index.js";
import { ArtifactStore } from "./artifacts/store.js";
import { createAuditService, type AuditService } from "./audit/index.js";
import type { LoginRateLimiter, LogoutRateLimiter } from "./auth/rate-limit.js";
import {
  createRegistrationService,
  type RegistrationService,
} from "./auth/registration.js";
import {
  createCaptureEnqueuer,
  createTestFailureService,
  createWebhookCaptureService,
  loadHookCaptureSettings,
  type TestFailureService,
  type WebhookCaptureService,
} from "./capture/index.js";
import { createAuthService, type AuthService } from "./auth/service.js";
import { loadServerConfig } from "./config.js";
import { createApprovalRepository } from "./db/approval-repository.js";
import { createAuditRepository } from "./db/audit-repository.js";
import { createAuthRepository } from "./db/auth-repository.js";
import { createCaptureRepository } from "./db/capture-repository.js";
import { createDiagnosisRepository } from "./db/diagnosis-repository.js";
import { createLlmTraceRepository } from "./db/llm-trace-repository.js";
import { createPatchPlanRepository } from "./db/patch-plan-repository.js";
import { createOverviewRepository } from "./db/overview-repository.js";
import { createRegistrationRepository } from "./db/registration-repository.js";
import { createReplayRepository } from "./db/replay-repository.js";
import { createVerifyProdRepository } from "./db/verify-prod-repository.js";
import { createReportsRepository } from "./db/report-repository.js";
import { createFailureService, type FailureService } from "./failures/index.js";
import { createDemoService, type DemoService } from "./demo/index.js";
import { findTenantBySlug } from "./db/tenant.js";
import { createInstanceRepository } from "./db/instance-repository.js";
import { createFailuresRepository } from "./db/repositories/failures.js";
import { createPool } from "./db/pool.js";
import {
  createInstanceService,
  type InstanceService,
} from "./instances/service.js";
import { createLLMPort } from "./llm/index.js";
import {
  createMetricsRegistry,
  type MetricsRegistry,
} from "./metrics/index.js";
import {
  createJsonArtifactReader,
  type DiagnosisService,
} from "./pipeline/diagnose.js";
import { createLlmDiagnosisService } from "./pipeline/diagnose-llm.js";
import {
  createPatchPlanService,
  type PatchPlanService,
} from "./pipeline/patch-plan.js";
import { createInstanceClientResolver } from "./n8n/index.js";
import { createJobQueue } from "./queue/job-queue.js";
import {
  createReplayEnqueuer,
  createReplayService,
  type ReplayService,
} from "./replay/index.js";
import { createReportsService, type ReportsService } from "./reports/index.js";
import { createOverviewService, type OverviewService } from "./overview/index.js";
import {
  createSettingsService,
  type SettingsService,
} from "./settings/index.js";
import {
  loadEncryptionConfig,
  type EncryptionConfig,
} from "./security/crypto.js";
import {
  createVerifyProdEnqueuer,
  createVerifyProdService,
  type VerifyProdService,
} from "./verify-prod/index.js";
import { loadPublishPollSettings } from "./publish/index.js";

export interface CreateAppOptions {
  auth?: AuthService;
  loginRateLimiter?: LoginRateLimiter;
  logoutRateLimiter?: LogoutRateLimiter;
  registerRateLimiter?: LoginRateLimiter;
  registration?: RegistrationService;
  artifacts?: ArtifactStore;
  artifactStore?: ArtifactStore;
  instances?: InstanceService;
  capture?: WebhookCaptureService;
  testFailure?: TestFailureService;
  failures?: FailureService;
  diagnosis?: DiagnosisService;
  patchPlanning?: PatchPlanService;
  patch?: PatchPlanService;
  patchPlan?: PatchPlanService;
  replay?: ReplayService;
  replays?: ReplayService;
  approval?: ApprovalService;
  approvals?: ApprovalService;
  verifyProd?: VerifyProdService;
  verify?: VerifyProdService;
  audit?: AuditService;
  demo?: DemoService;
  reports?: ReportsService;
  overview?: OverviewService;
  settings?: SettingsService;
  metrics?: MetricsRegistry;
  publicUrl?: string | null;
}

function createDefaultAuthService(): AuthService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createAuthService({ repository: createAuthRepository(pool) });
}

function createDefaultRegistrationService(): RegistrationService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createRegistrationService({
    repository: createRegistrationRepository(pool),
  });
}

function createDefaultInstanceService(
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

function createDefaultFailureService(): FailureService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createFailureService({ repository: createFailuresRepository(pool) });
}

function createDefaultDemoService(failures: FailureService): DemoService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createDemoService({
    findTenantBySlug: (slug) => findTenantBySlug(pool, slug),
    failures,
  });
}

function createDefaultAuditService(): AuditService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createAuditService({ repository: createAuditRepository(pool) });
}

function createDefaultReportsService(): ReportsService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createReportsService({ repository: createReportsRepository(pool) });
}

function createDefaultOverviewService(): OverviewService {
  const pool = createPool(loadServerConfig().databaseUrl);
  pool.on("error", () => undefined);
  return createOverviewService({ repository: createOverviewRepository(pool) });
}

function createDefaultDiagnosisService(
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

function createDefaultPatchPlanningService(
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

function createDefaultReplayService(artifacts: ArtifactStore): ReplayService {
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

function createDefaultCaptureService(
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
    settings: loadHookCaptureSettings(),
  });
}

function createDefaultTestFailureService(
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
  });
}

function createDefaultApprovalService(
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

function createDefaultVerifyProdService(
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

/**
 * Composes the v2 API: CSP, auth guard, routes, and explicit JSON fallbacks
 * for unknown routes and unexpected failures (mirrors `src/receiver/app.ts`).
 */
export function createApp(options: CreateAppOptions = {}): Hono<AppEnv> {
  let sharedEncryption: EncryptionConfig | null = null;
  const encryption = (): EncryptionConfig => {
    if (sharedEncryption === null) sharedEncryption = loadEncryptionConfig();
    return sharedEncryption;
  };
  const auth = options.auth ?? createDefaultAuthService();
  const registration =
    options.registration ?? createDefaultRegistrationService();
  const artifacts = options.artifacts ?? options.artifactStore ?? new ArtifactStore();
  const instances = options.instances ?? createDefaultInstanceService(encryption());
  const capture =
    options.capture ?? createDefaultCaptureService(instances, artifacts);
  const testFailure =
    options.testFailure ??
    createDefaultTestFailureService(instances, artifacts);
  const failures = options.failures ?? createDefaultFailureService();
  const diagnosis = options.diagnosis ?? createDefaultDiagnosisService(artifacts);
  const patchPlanning =
    options.patchPlanning ??
    options.patch ??
    options.patchPlan ??
    createDefaultPatchPlanningService(artifacts);
  const replay =
    options.replay ?? options.replays ?? createDefaultReplayService(artifacts);
  const approval =
    options.approval ??
    options.approvals ??
    createDefaultApprovalService(artifacts, encryption());
  const verifyProd =
    options.verifyProd ??
    options.verify ??
    createDefaultVerifyProdService(encryption());
  const audit = options.audit ?? createDefaultAuditService();
  const demo = options.demo ?? createDefaultDemoService(failures);
  const reports = options.reports ?? createDefaultReportsService();
  const overview = options.overview ?? createDefaultOverviewService();
  const settings = options.settings ?? createSettingsService();
  const metrics = options.metrics ?? createMetricsRegistry();
  const publicUrl =
    options.publicUrl === undefined
      ? loadServerConfig().publicUrl
      : options.publicUrl;
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    await next();
    c.header(CONTENT_SECURITY_POLICY_HEADER, API_CONTENT_SECURITY_POLICY);
  });
  registerMetrics(app, metrics);
  app.use("/api/*", createAuthMiddleware(auth));
  registerHealthRoute(app);
  registerAuthRoutes(
    app,
    auth,
    options.loginRateLimiter,
    options.logoutRateLimiter,
  );
  registerAccountRoutes(app, registration, {
    rateLimiter: options.registerRateLimiter,
  });
  registerArtifactRoutes(app, artifacts);
  registerInstanceRoutes(app, instances, testFailure, { publicUrl });
  registerFailureRoutes(app, failures, diagnosis);
  registerPatchRoutes(app, patchPlanning, failures);
  registerReplayRoutes(app, replay);
  registerApprovalRoutes(app, approval);
  registerVerifyProdRoutes(app, verifyProd);
  registerAuditRoutes(app, audit);
  registerDemoRoutes(app, demo);
  registerReportRoutes(app, reports);
  registerOverviewRoutes(app, overview);
  registerSettingsRoutes(app, settings);
  registerHookRoutes(app, capture);
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((_err, c) => {
    c.header(CONTENT_SECURITY_POLICY_HEADER, API_CONTENT_SECURITY_POLICY);
    return c.json({ error: "internal_error" }, 500);
  });
  return app;
}
