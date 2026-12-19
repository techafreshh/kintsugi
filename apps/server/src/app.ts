import { Hono } from "hono";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";
import { registerArtifactRoutes } from "./api/artifacts.js";
import { registerAuthRoutes } from "./api/auth.js";
import { createAuthMiddleware } from "./api/auth-middleware.js";
import { registerHealthRoute } from "./api/health.js";
import { registerInstanceRoutes } from "./api/instances.js";
import type { AppEnv } from "./api/types.js";
import { ArtifactStore } from "./artifacts/store.js";
import type { LoginRateLimiter, LogoutRateLimiter } from "./auth/rate-limit.js";
import { createAuthService, type AuthService } from "./auth/service.js";
import { loadServerConfig } from "./config.js";
import { createAuthRepository } from "./db/auth-repository.js";
import { createInstanceRepository } from "./db/instance-repository.js";
import { createPool } from "./db/pool.js";
import {
  createInstanceService,
  type InstanceService,
} from "./instances/service.js";
import { loadEncryptionConfig } from "./security/crypto.js";

export interface CreateAppOptions {
  auth?: AuthService;
  loginRateLimiter?: LoginRateLimiter;
  logoutRateLimiter?: LogoutRateLimiter;
  artifacts?: ArtifactStore;
  artifactStore?: ArtifactStore;
  instances?: InstanceService;
}

function createDefaultAuthService(): AuthService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createAuthService({ repository: createAuthRepository(pool) });
}

function createDefaultInstanceService(): InstanceService {
  const { databaseUrl } = loadServerConfig();
  const pool = createPool(databaseUrl);
  pool.on("error", () => undefined);
  return createInstanceService({
    repository: createInstanceRepository(pool),
    encryption: loadEncryptionConfig(),
  });
}

/**
 * Composes the v2 API: CSP, auth guard, routes, and explicit JSON fallbacks
 * for unknown routes and unexpected failures (mirrors `src/receiver/app.ts`).
 */
export function createApp(options: CreateAppOptions = {}): Hono<AppEnv> {
  const auth = options.auth ?? createDefaultAuthService();
  const artifacts = options.artifacts ?? options.artifactStore ?? new ArtifactStore();
  const instances = options.instances ?? createDefaultInstanceService();
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    await next();
    c.header(CONTENT_SECURITY_POLICY_HEADER, API_CONTENT_SECURITY_POLICY);
  });
  app.use("/api/*", createAuthMiddleware(auth));
  registerHealthRoute(app);
  registerAuthRoutes(
    app,
    auth,
    options.loginRateLimiter,
    options.logoutRateLimiter,
  );
  registerArtifactRoutes(app, artifacts);
  registerInstanceRoutes(app, instances);
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((_err, c) => {
    c.header(CONTENT_SECURITY_POLICY_HEADER, API_CONTENT_SECURITY_POLICY);
    return c.json({ error: "internal_error" }, 500);
  });
  return app;
}
