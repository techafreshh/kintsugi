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
import { registerTracing } from "./api/tracing.js";
import { registerPatchRoutes } from "./api/patches.js";
import { registerReplayRoutes } from "./api/replays.js";
import { registerReportRoutes } from "./api/reports.js";
import { registerSettingsRoutes } from "./api/settings.js";
import { registerVerifyProdRoutes } from "./api/verify-prod.js";
import type { AppEnv } from "./api/types.js";
import {
  createDefaultApprovalService,
  createDefaultAuditService,
  createDefaultAuthService,
  createDefaultCaptureService,
  createDefaultDemoService,
  createDefaultDiagnosisService,
  createDefaultFailureService,
  createDefaultInstanceService,
  createDefaultOverviewService,
  createDefaultPatchPlanningService,
  createDefaultRegistrationService,
  createDefaultReplayService,
  createDefaultReportsService,
  createDefaultTestFailureService,
  createDefaultVerifyProdService,
  createLazyEncryptionConfig,
} from "./app-defaults.js";
import type { ApprovalService } from "./approvals/index.js";
import { ArtifactStore } from "./artifacts/store.js";
import type { AuditService } from "./audit/index.js";
import type { LoginRateLimiter, LogoutRateLimiter } from "./auth/rate-limit.js";
import type { RegistrationService } from "./auth/registration.js";
import type { AuthService } from "./auth/service.js";
import type {
  TestFailureService,
  WebhookCaptureService,
} from "./capture/index.js";
import { loadServerConfig } from "./config.js";
import type { DemoService } from "./demo/index.js";
import type { FailureService } from "./failures/index.js";
import type { InstanceService } from "./instances/service.js";
import type { Logger } from "./logging/index.js";
import {
  createMetricsRegistry,
  type MetricsRegistry,
} from "./metrics/index.js";
import type { DiagnosisService } from "./pipeline/diagnose.js";
import type { PatchPlanService } from "./pipeline/patch-plan.js";
import type { ReplayService } from "./replay/index.js";
import type { ReportsService } from "./reports/index.js";
import type { OverviewService } from "./overview/index.js";
import {
  createSettingsService,
  type SettingsService,
} from "./settings/index.js";
import {
  createSpanLogEmitter,
  createTelemetry,
  type Telemetry,
} from "./tracing/index.js";
import type { VerifyProdService } from "./verify-prod/index.js";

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
  logger?: Logger;
  telemetry?: Telemetry;
  publicUrl?: string | null;
}

/**
 * Composes the v2 API: CSP, auth guard, routes, and explicit JSON fallbacks
 * for unknown routes and unexpected failures (mirrors `src/receiver/app.ts`).
 * DB-backed default services are lazily constructed by `app-defaults.ts`.
 */
export function createApp(options: CreateAppOptions = {}): Hono<AppEnv> {
  const encryption = createLazyEncryptionConfig();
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
  const telemetry =
    options.telemetry ??
    createTelemetry({
      env: process.env,
      serviceName: "api",
      onSpan: options.logger
        ? createSpanLogEmitter(options.logger)
        : undefined,
    });
  const publicUrl =
    options.publicUrl === undefined
      ? loadServerConfig().publicUrl
      : options.publicUrl;
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    await next();
    c.header(CONTENT_SECURITY_POLICY_HEADER, API_CONTENT_SECURITY_POLICY);
  });
  registerTracing(app, telemetry, options.logger);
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
