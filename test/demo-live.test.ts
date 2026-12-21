import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { createApp } from "../apps/server/src/app.js";
import { ArtifactStore } from "../apps/server/src/artifacts/store.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import {
  DEMO_FAILURE_DIAGNOSED_ID,
  DEMO_FAILURE_PATCHED_ID,
  DEMO_FAILURE_VERIFIED_ID,
  DEMO_TENANT_ID,
} from "../apps/server/src/demo/ids.js";
import { createDemoSeeder } from "../apps/server/src/demo/seeder.js";
import { createDemoService } from "../apps/server/src/demo/service.js";
import { createDemoRepository } from "../apps/server/src/db/demo-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { createFailuresRepository } from "../apps/server/src/db/repositories/failures.js";
import { findTenantBySlug } from "../apps/server/src/db/tenant.js";
import { createFailureService } from "../apps/server/src/failures/index.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";

/**
 * Live demo seeder/API contract (issue #109): idempotent real Postgres upserts
 * under RLS, pre-seed and unknown-id 404s, public unauthenticated demo reads,
 * and protected app routes / demo-tenant mutation refusal.
 */

const baseDatabaseUrl = resolveDatabaseUrl(process.env);

async function databaseReachable(url: string): Promise<boolean> {
  const pool = createAdminPool(url, { connectionTimeoutMillis: 1000, max: 1 });
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

const liveDatabaseAvailable = await databaseReachable(baseDatabaseUrl);
const describeLive = liveDatabaseAvailable ? describe : describe.skip;

const artifactsRoot = mkdtempSync(join(tmpdir(), "kintsugi-demo-live-"));
const TOKEN_DEMO = "demo-live-session-token";
const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const LOADER_URL = pathToFileURL(resolve(REPO_ROOT, "eval/loader.mjs")).href;
const API_ENTRY = resolve(REPO_ROOT, "apps/server/src/main.ts");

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

interface SpawnedApi {
  child: ChildProcess;
  logs(): string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

function spawnApi(env: NodeJS.ProcessEnv): SpawnedApi {
  const child = spawn(
    process.execPath,
    [
      "--experimental-transform-types",
      "--no-warnings",
      "--import",
      LOADER_URL,
      API_ENTRY,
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
  spawned: SpawnedApi,
  port: number,
  timeoutMs = 15_000,
): Promise<void> {
  const url = `http://127.0.0.1:${port}/healthz`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (spawned.child.exitCode !== null || spawned.child.signalCode !== null) {
      throw new Error(`api exited before becoming ready:\n${spawned.logs()}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.status === 200 && (await response.text()) === '{"ok":true}') {
        return;
      }
    } catch {
      // Not listening yet.
    }
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${url}:\n${spawned.logs()}`);
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolveResult, rejectResult) => {
    const timer = setTimeout(() => rejectResult(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolveResult(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        rejectResult(error);
      },
    );
  });
}

async function stopWithSignal(
  spawned: SpawnedApi,
  signal: NodeJS.Signals,
  budgetMs: number,
): Promise<{ code: number | null; signal: NodeJS.Signals | null; logs: string }> {
  spawned.child.kill(signal);
  try {
    const exit = await withTimeout(
      spawned.exited,
      budgetMs,
      `api did not exit within ${budgetMs}ms`,
    );
    return { ...exit, logs: spawned.logs() };
  } catch (error) {
    if (spawned.child.exitCode === null && spawned.child.signalCode === null) {
      spawned.child.kill("SIGKILL");
      await spawned.exited.catch(() => undefined);
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${message}\n${spawned.logs()}`);
  }
}

async function killIfRunning(spawned: SpawnedApi): Promise<void> {
  if (spawned.child.exitCode === null && spawned.child.signalCode === null) {
    spawned.child.kill("SIGKILL");
    await spawned.exited.catch(() => undefined);
  }
}

afterAll(() => {
  rmSync(artifactsRoot, { recursive: true, force: true });
});

class TokenAuthService implements AuthService {
  readonly sessions = new Map<string, string>();

  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    const tenantId = this.sessions.get(token);
    if (tenantId === undefined) return null;
    return {
      tenantId,
      userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      role: "owner",
    };
  }

  async logout(_token: string, _tenantId: string): Promise<void> {}
}

const instancesStub: InstanceService = {
  async create() {
    throw new Error("unused");
  },
  async list() {
    return [];
  },
  async get() {
    return null;
  },
  async rotateKey() {
    return null;
  },
  async disconnect() {
    return null;
  },
  async authenticateHook() {
    return { status: "not_found" as const };
  },
};

const captureStub = {
  maxPayloadBytes: 1024,
  async capture() {
    return { status: "not_found" as const };
  },
};

describeLive("demo seeder and public API against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_demo_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let testUrlText = "";

  function buildApp(): {
    app: ReturnType<typeof createApp>;
    auth: TokenAuthService;
  } {
    const auth = new TokenAuthService();
    const failures = createFailureService({
      repository: createFailuresRepository(applicationPool!),
    });
    const demo = createDemoService({
      findTenantBySlug: (slug) => findTenantBySlug(applicationPool!, slug),
      failures,
    });
    const app = createApp({
      auth,
      artifacts: new ArtifactStore({ root: artifactsRoot }),
      instances: instancesStub,
      capture: captureStub,
      failures,
      demo,
    });
    return { app, auth };
  }

  async function tableCount(table: string): Promise<number> {
    const result = await adminPool!.query(
      `SELECT count(*)::int AS count FROM ${table}`,
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  beforeAll(async () => {
    baseAdminPool = createAdminPool(baseDatabaseUrl, { max: 1 });
    await baseAdminPool.query(`CREATE DATABASE ${databaseName}`);

    const testUrl = new URL(baseDatabaseUrl);
    testUrl.pathname = `/${databaseName}`;
    testUrlText = testUrl.toString();
    const admin = createAdminPool(testUrlText, { max: 2 });
    admin.on("error", () => undefined);
    adminPool = admin;
    const client = await admin.connect();
    try {
      const migrations = await loadMigrations();
      await runMigrations(client as unknown as MigrationClient, migrations);
    } finally {
      client.release();
    }

    applicationPool = createPool(testUrlText);
    applicationPool.on("error", () => undefined);
  }, 60_000);

  afterAll(async () => {
    if (applicationPool !== undefined) {
      await applicationPool.end().catch(() => undefined);
    }
    if (adminPool !== undefined) await adminPool.end().catch(() => undefined);
    if (baseAdminPool !== undefined) {
      await baseAdminPool
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
      await baseAdminPool.end().catch(() => undefined);
    }
  }, 30_000);

  it("returns 404 from /api/demo before the demo tenant is seeded", async () => {
    const { app } = buildApp();
    const overview = await app.request("/api/demo");
    expect(overview.status).toBe(404);
    expect(await overview.json()).toEqual({ error: "not_found" });
    const detail = await app.request(
      `/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
    );
    expect(detail.status).toBe(404);
    expect(await detail.json()).toEqual({ error: "not_found" });
  });

  it("seeds idempotently with stable tenant, rows, and counts on a second run", async () => {
    const seeder = createDemoSeeder({
      repository: createDemoRepository(adminPool!),
    });
    const first = await seeder.run();
    expect(first).toEqual({
      ok: true,
      tenantId: DEMO_TENANT_ID,
      tenantSlug: "demo",
      counts: {
        tenants: 1,
        instances: 1,
        failures: 3,
        diagnoses: 3,
        patches: 3,
        replays: 3,
      },
    });

    const second = await seeder.run();
    expect(second).toEqual(first);

    const tenants = await adminPool!.query(
      "SELECT id, slug FROM tenants WHERE slug = 'demo'",
    );
    expect(tenants.rows).toHaveLength(1);
    expect(String(tenants.rows[0]?.id)).toBe(DEMO_TENANT_ID);
    for (const table of [
      "instances",
      "failures",
      "diagnoses",
      "patches",
      "replays",
    ]) {
      const expected = table === "instances" ? 1 : 3;
      expect(await tableCount(table), table).toBe(expected);
    }
    for (const table of ["users", "approvals", "audit_events", "llm_traces"]) {
      expect(await tableCount(table), table).toBe(0);
    }

    const ids = await adminPool!.query(
      "SELECT id FROM failures ORDER BY created_at DESC, id DESC",
    );
    expect(ids.rows.map((row) => String(row.id))).toEqual([
      DEMO_FAILURE_VERIFIED_ID,
      DEMO_FAILURE_PATCHED_ID,
      DEMO_FAILURE_DIAGNOSED_ID,
    ]);
  });

  it("serves public demo reads without a session and protects app mutations", async () => {
    const { app, auth } = buildApp();

    const overview = await app.request("/api/demo");
    expect(overview.status).toBe(200);
    const overviewBody = (await overview.json()) as Record<string, unknown>;
    expect(overviewBody.ok).toBe(true);
    expect(overviewBody.tenant).toEqual({
      slug: "demo",
      name: "Kintsugi Demo Workspace",
    });
    const failures = overviewBody.failures as Array<Record<string, unknown>>;
    expect(failures).toHaveLength(3);
    expect(failures[0]?.id).toBe(DEMO_FAILURE_VERIFIED_ID);
    expect(JSON.stringify(overviewBody)).not.toContain("tenant_id");
    expect(JSON.stringify(overviewBody)).not.toContain("artifact_key");

    const detail = await app.request(
      `/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
    );
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody.id).toBe(DEMO_FAILURE_VERIFIED_ID);
    expect((detailBody.diagnosis as Record<string, unknown>).failure_class).toBe(
      "rate_limit",
    );
    expect(detailBody.patches).toHaveLength(1);
    expect(detailBody.replays).toHaveLength(1);
    const detailText = JSON.stringify(detailBody);
    for (const forbidden of [
      "tenant_id",
      "artifact_key",
      "audit_summary",
      "llm_traces",
      '"traces"',
    ]) {
      expect(detailText, forbidden).not.toContain(forbidden);
    }

    const unknown = await app.request(
      "/api/demo/failures/00000000-0000-4000-8000-000000000099",
    );
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "not_found" });

    const postDemo = await app.request("/api/demo", { method: "POST" });
    expect(postDemo.status).toBe(405);
    expect(await postDemo.json()).toEqual({ error: "method_not_allowed" });

    const unauthList = await app.request("/api/failures");
    expect(unauthList.status).toBe(401);
    const unauthMutation = await app.request(
      `/api/failures/${DEMO_FAILURE_VERIFIED_ID}/dismiss`,
      { method: "POST" },
    );
    expect(unauthMutation.status).toBe(401);

    auth.sessions.set(TOKEN_DEMO, DEMO_TENANT_ID);
    const demoMutation = await app.request("/api/instances", {
      method: "POST",
      headers: { cookie: `kintsugi_session=${TOKEN_DEMO}` },
    });
    expect(demoMutation.status).toBe(403);
    expect(await demoMutation.json()).toEqual({ error: "demo_read_only" });
  });

  it("reseeds the demo workspace before serving from the standalone API entrypoint", async () => {
    await adminPool!.query("DELETE FROM tenants WHERE slug = 'demo'");
    const clearedApp = buildApp();
    const cleared = await clearedApp.app.request("/api/demo");
    expect(cleared.status).toBe(404);
    expect(await cleared.json()).toEqual({ error: "not_found" });

    const port = await freePort();
    const apiArtifactsDir = mkdtempSync(join(tmpdir(), "kintsugi-demo-live-api-"));
    const spawned = spawnApi({
      ...process.env,
      PORT: String(port),
      DATABASE_URL: testUrlText,
      KINTSUGI_SEED_DEMO: "",
      KINTSUGI_ARTIFACTS_DIR: apiArtifactsDir,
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
      KINTSUGI_ENCRYPTION_KEY: "",
      KINTSUGI_ENCRYPTION_KEY_ID: "",
      KINTSUGI_RUNNER_URL: "",
      KINTSUGI_RUNNER_TOKEN_SECRET: "",
      DASHBOARD_TOKEN: "",
      KINTSUGI_PUBLIC_URL: "",
    });
    const base = `http://127.0.0.1:${port}`;
    try {
      await waitForHealthy(spawned, port);

      const overviewResponse = await fetch(`${base}/api/demo`);
      expect(overviewResponse.status).toBe(200);
      const overview = (await overviewResponse.json()) as {
        ok: boolean;
        tenant: { slug: string };
        failures: Array<{ id: string }>;
      };
      expect(overview.ok).toBe(true);
      expect(overview.tenant.slug).toBe("demo");
      expect(overview.failures).toHaveLength(3);
      expect(overview.failures.map((failure) => failure.id)).toContain(
        DEMO_FAILURE_VERIFIED_ID,
      );

      const detailResponse = await fetch(
        `${base}/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
      );
      expect(detailResponse.status).toBe(200);
      const detail = (await detailResponse.json()) as {
        ok: boolean;
        id: string;
      };
      expect(detail.ok).toBe(true);
      expect(detail.id).toBe(DEMO_FAILURE_VERIFIED_ID);

      const result = await stopWithSignal(spawned, "SIGTERM", 8000);
      expect(result.code).toBe(0);
      expect(result.signal).toBeNull();
      expect(result.logs).toContain("kintsugi demo workspace ready");
    } finally {
      await killIfRunning(spawned);
      rmSync(apiArtifactsDir, { recursive: true, force: true });
    }
  }, 30_000);
});
