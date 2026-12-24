import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { createAuthMiddleware } from "../apps/server/src/api/auth-middleware.js";
import { registerDemoRoutes } from "../apps/server/src/api/demo.js";
import type { AppEnv } from "../apps/server/src/api/types.js";
import type {
  AuthContext,
  AuthService,
  LoginInput,
  LoginResult,
} from "../apps/server/src/auth/service.js";
import { buildDemoFixture } from "../apps/server/src/demo/fixture.js";
import {
  DEMO_FAILURE_DIAGNOSED_ID,
  DEMO_FAILURE_PATCHED_ID,
  DEMO_FAILURE_VERIFIED_ID,
  DEMO_TENANT_ID,
} from "../apps/server/src/demo/ids.js";
import { createDemoService } from "../apps/server/src/demo/service.js";
import type {
  DemoFixture,
  DemoFixtureFailure,
} from "../apps/server/src/demo/types.js";
import {
  createFailureService,
  type FailureDetailData,
  type FailureDiagnosis,
  type FailureListFilters,
  type FailureListRow,
  type FailurePatch,
  type FailureRecord,
  type FailureReplay,
  type FailureRepository,
} from "../apps/server/src/failures/index.js";

/**
 * Demo API contract (issue #109): public unauthenticated reads, safe public
 * projections, 404/405 mapping, and read-only auth boundaries for the demo
 * tenant.
 */

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const TOKEN_DEMO = "demo-session-token";
const TOKEN_A = "tenant-a-session-token";
const TOKEN_UNKNOWN = "unknown-session-token";

const fixture: DemoFixture = buildDemoFixture();

class FakeAuthService implements AuthService {
  readonly verifyCalls: string[] = [];

  async login(_input: LoginInput): Promise<LoginResult | null> {
    return null;
  }

  async verifySession(token: string): Promise<AuthContext | null> {
    this.verifyCalls.push(token);
    if (token === TOKEN_DEMO) {
      return { tenantId: DEMO_TENANT_ID, userId: USER_A, role: "owner" };
    }
    if (token === TOKEN_A) {
      return { tenantId: TENANT_A, userId: USER_A, role: "owner" };
    }
    return null;
  }

  async logout(_token: string, _tenantId: string): Promise<void> {}
}

function toFailureRecord(
  tenantId: string,
  failure: DemoFixtureFailure,
): FailureRecord {
  return {
    id: failure.id,
    tenantId,
    instanceId: failure.instanceId,
    workflowId: failure.workflowId,
    executionId: failure.executionId,
    status: failure.status,
    artifactKey: `tenant/${tenantId}/${failure.id}`,
    payloadObjectKey: `tenant/${tenantId}/${failure.id}-payload`,
    timeline: failure.timeline,
    timelineObjectKey: `tenant/${tenantId}/${failure.id}-timeline`,
    executionObjectKey: `tenant/${tenantId}/${failure.id}-execution`,
    workflowObjectKey: `tenant/${tenantId}/${failure.id}-workflow`,
    errorMessage: failure.errorMessage,
    payload: failure.payload,
    captureCompletedAt: failure.captureCompletedAt,
    patchRefusalReason: failure.patchRefusalReason ?? null,
    snapshotArtifactKey:
      failure.patch === null
        ? null
        : `tenant/${tenantId}/snapshot-${failure.patch.id}`,
    snapshotVersionId: "version-1",
    publishedVersionId: "version-2",
    publishedAt: failure.updatedAt,
    rolledBackAt: null,
    restoredVersionId: null,
    verifiedAt: failure.verifiedAt ?? null,
    verifiedExecutionId: failure.verifiedExecutionId ?? null,
    mttrMs: failure.mttrMs ?? null,
    createdAt: failure.createdAt,
    updatedAt: failure.updatedAt,
  };
}

function toDiagnosis(
  tenantId: string,
  failure: DemoFixtureFailure,
): FailureDiagnosis {
  return {
    id: failure.diagnosis.id,
    tenantId,
    failureId: failure.id,
    failureClass: failure.diagnosis.failureClass,
    summary: failure.diagnosis.summary,
    confidence: failure.diagnosis.confidence,
    createdAt: failure.diagnosis.createdAt,
    rootCause: failure.diagnosis.rootCause,
    ruleHits: failure.diagnosis.ruleHits,
    evidence: failure.diagnosis.evidence,
    model: failure.diagnosis.model,
    mode: failure.diagnosis.mode,
    affectedNodes: failure.diagnosis.affectedNodes,
    recommendedFix: failure.diagnosis.recommendedFix,
    complex: failure.diagnosis.complex,
  };
}

function toPatch(tenantId: string, failure: DemoFixtureFailure): FailurePatch {
  if (failure.patch === null) throw new Error("fixture patch missing");
  const patch = failure.patch;
  return {
    id: patch.id,
    tenantId,
    failureId: failure.id,
    diagnosisId: failure.diagnosis.id,
    status: patch.status,
    riskLevel: patch.riskLevel,
    snapshotArtifactKey: `tenant/${tenantId}/snapshot-${patch.id}`,
    snapshotVersionId: "version-1",
    publishedVersionId: "version-2",
    publishedAt: failure.updatedAt,
    rolledBackAt: null,
    restoredVersionId: null,
    verifiedAt: patch.verifiedAt ?? null,
    verifiedExecutionId: patch.verifiedExecutionId ?? null,
    mttrMs: patch.mttrMs ?? null,
    patch: patch.patch,
    createdAt: patch.createdAt,
    updatedAt: patch.updatedAt,
  };
}

function toReplay(tenantId: string, failure: DemoFixtureFailure): FailureReplay {
  if (failure.patch === null || failure.replay === null) {
    throw new Error("fixture replay missing");
  }
  const replay = failure.replay;
  return {
    id: replay.id,
    tenantId,
    failureId: failure.id,
    patchId: failure.patch.id,
    status: replay.status,
    runnerType: replay.runnerType,
    assertions: replay.assertions,
    outcome: replay.outcome,
    mockedCalls: replay.mockedCalls,
    violations: replay.violations,
    logsObjectKey: `tenant/${tenantId}/${failure.id}-logs`,
    durationMs: replay.durationMs,
    startedAt: replay.startedAt,
    completedAt: replay.completedAt,
    result: replay.result,
    createdAt: replay.createdAt,
  };
}

function toDetailData(
  tenantId: string,
  failure: DemoFixtureFailure,
): FailureDetailData {
  return {
    ...toFailureRecord(tenantId, failure),
    diagnosis: toDiagnosis(tenantId, failure),
    patches: failure.patch === null ? [] : [toPatch(tenantId, failure)],
    replays: failure.replay === null ? [] : [toReplay(tenantId, failure)],
    auditEvents: [
      {
        id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
        tenantId,
        actor: "api",
        action: "status_transition",
        payload: { failure_id: failure.id },
        createdAt: failure.createdAt,
      },
    ],
    traces: [
      {
        id: "ffffffff-ffff-4fff-8fff-fffffffffff1",
        tenantId,
        failureId: failure.id,
        diagnosisId: failure.diagnosis.id,
        stage: "diagnose",
        model: "kintsugi-rules",
        mode: "rules",
        durationMs: 120,
        tokensIn: 0,
        tokensOut: 0,
        cost: 0,
        prompt: null,
        response: null,
        parsedVerdict: null,
        error: null,
        createdAt: failure.diagnosis.createdAt,
      },
    ],
  };
}

function makeFixtureFailureService(empty = false): ReturnType<typeof createFailureService> {
  const tenantId = DEMO_TENANT_ID;
  const failures = empty ? [] : fixture.failures;
  const details = new Map<string, FailureDetailData>();
  for (const failure of failures) {
    details.set(failure.id, toDetailData(tenantId, failure));
  }
  const repository: FailureRepository = {
    async list(
      requestedTenantId: string,
      _filters: FailureListFilters,
    ): Promise<FailureListRow[]> {
      if (requestedTenantId !== tenantId) return [];
      return failures.map((failure) => ({
        ...toFailureRecord(tenantId, failure),
        latestDiagnosisClass: failure.diagnosis.failureClass,
      }));
    },
    async findDetail(
      requestedTenantId: string,
      failureId: string,
    ): Promise<FailureDetailData | null> {
      if (requestedTenantId !== tenantId) return null;
      return details.get(failureId) ?? null;
    },
    async applyStatusTransition() {
      return { status: "not_found" as const };
    },
  };
  return createFailureService({ repository });
}

function makeDemoService(
  options: { empty?: boolean; tenantMissing?: boolean; tenantId?: string } = {},
): ReturnType<typeof createDemoService> {
  const failures = makeFixtureFailureService(options.empty === true);
  return createDemoService({
    findTenantBySlug: async (slug) => {
      if (options.tenantMissing === true || slug !== "demo") return null;
      return {
        id: options.tenantId ?? DEMO_TENANT_ID,
        slug: "demo",
        name: fixture.tenant.name,
      };
    },
    failures,
  });
}

interface Harness {
  app: Hono<AppEnv>;
  auth: FakeAuthService;
  calls: { failures: number; instancesGet: number; instancesPost: number; login: number };
}

function makeHarness(demo = makeDemoService()): Harness {
  const auth = new FakeAuthService();
  const calls = { failures: 0, instancesGet: 0, instancesPost: 0, login: 0 };
  const app = new Hono<AppEnv>();
  app.use("/api/*", createAuthMiddleware(auth));
  app.post("/api/auth/login", (c) => {
    calls.login += 1;
    return c.json({ ok: true }, 200);
  });
  registerDemoRoutes(app, demo);
  app.get("/api/failures", (c) => {
    calls.failures += 1;
    return c.json({ failures: [] }, 200);
  });
  app.get("/api/instances", (c) => {
    calls.instancesGet += 1;
    return c.json({ instances: [] }, 200);
  });
  app.post("/api/instances", (c) => {
    calls.instancesPost += 1;
    return c.json({ ok: true }, 200);
  });
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  return { app, auth, calls };
}

describe("public demo routes", () => {
  it("serves overview and detail without a session and skips session verification", async () => {
    const { app, auth } = makeHarness();

    const overview = await app.request("/api/demo");
    expect(overview.status).toBe(200);
    const overviewBody = (await overview.json()) as Record<string, unknown>;
    expect(overviewBody.ok).toBe(true);
    expect(overviewBody.tenant).toEqual({
      slug: "demo",
      name: fixture.tenant.name,
    });
    const failures = overviewBody.failures as Array<Record<string, unknown>>;
    expect(failures).toHaveLength(3);
    expect(failures.map((item) => item.id)).toEqual([
      DEMO_FAILURE_VERIFIED_ID,
      DEMO_FAILURE_PATCHED_ID,
      fixture.failures[2]?.id,
    ]);
    expect(failures[0]).toMatchObject({
      status: "verified",
      workflow_id: "wf-invoice-sync",
      execution_id: "exec-demo-invoice-1042",
    });
    expect(typeof failures[0]?.fingerprint).toBe("string");
    expect(JSON.stringify(overviewBody)).not.toContain("tenant_id");
    expect(JSON.stringify(overviewBody)).not.toContain("artifact_key");

    const detail = await app.request(
      `/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
    );
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody.ok).toBe(true);
    expect(detailBody.id).toBe(DEMO_FAILURE_VERIFIED_ID);
    expect(detailBody.status).toBe("verified");
    expect(
      (detailBody.diagnosis as Record<string, unknown>).failure_class,
    ).toBe("rate_limit");
    expect(detailBody.patches).toHaveLength(1);
    expect(detailBody.replays).toHaveLength(1);
    expect(detailBody.timeline).toHaveLength(3);
    const demoPatch = (detailBody.patches as Array<Record<string, unknown>>)[0]!;
    expect(demoPatch.validation).toMatchObject({
      valid: true,
      ok: true,
      passed: true,
      status: "valid",
      result: "valid",
      risk_level: "low",
    });
    expect(demoPatch.validation_result).toEqual(demoPatch.validation);
    expect(
      (demoPatch.validation as Record<string, unknown>).checks,
    ).toHaveLength(4);

    const serialized = JSON.stringify(detailBody);
    for (const forbidden of [
      "tenant_id",
      "artifact_key",
      "payload_object_key",
      "timeline_object_key",
      "execution_object_key",
      "workflow_object_key",
      "snapshot_artifact_key",
      "snapshot_version_id",
      "published_version_id",
      "published_at",
      "rolled_back_at",
      "restored_version_id",
      "audit_summary",
      '"traces"',
      "llm_traces",
      "logs_object_key",
    ]) {
      expect(serialized, forbidden).not.toContain(forbidden);
    }

    const patchedDetail = await app.request(
      `/api/demo/failures/${DEMO_FAILURE_PATCHED_ID}`,
    );
    expect(patchedDetail.status).toBe(200);
    const patchedBody = (await patchedDetail.json()) as Record<string, unknown>;
    const patchedPatch = (patchedBody.patches as Array<Record<string, unknown>>)[0]!;
    expect(patchedPatch.validation).toMatchObject({
      valid: true,
      status: "valid",
      changed_line_count: 1,
    });
    expect(patchedPatch.validation_result).toEqual(patchedPatch.validation);

    const withCookie = await app.request("/api/demo", {
      headers: { cookie: `kintsugi_session=${TOKEN_UNKNOWN}` },
    });
    expect(withCookie.status).toBe(200);
    expect(auth.verifyCalls).toEqual([]);
  });

  it("serves the diagnosed 401 demo failure as a credential refusal with no patch or replay", async () => {
    const { app, auth } = makeHarness();
    const response = await app.request(
      `/api/demo/failures/${DEMO_FAILURE_DIAGNOSED_ID}`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      id: DEMO_FAILURE_DIAGNOSED_ID,
      status: "diagnosed",
      patch_refusal_reason: "credentials",
      refusal_reason: "credentials",
      patches: [],
      replays: [],
    });
    expect(
      (body.diagnosis as Record<string, unknown>).failure_class,
    ).toBe("credential_or_permission");
    expect(auth.verifyCalls).toEqual([]);
  });

  it("maps missing demo tenant, missing data, and unknown ids to 404 JSON", async () => {
    const missingTenant = makeHarness(makeDemoService({ tenantMissing: true }));
    const noTenantOverview = await missingTenant.app.request("/api/demo");
    expect(noTenantOverview.status).toBe(404);
    expect(await noTenantOverview.json()).toEqual({ error: "not_found" });
    const noTenantDetail = await missingTenant.app.request(
      `/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
    );
    expect(noTenantDetail.status).toBe(404);
    expect(await noTenantDetail.json()).toEqual({ error: "not_found" });

    const wrongTenant = makeHarness(
      makeDemoService({ tenantId: "00000000-0000-4000-8000-000000000099" }),
    );
    const wrongOverview = await wrongTenant.app.request("/api/demo");
    expect(wrongOverview.status).toBe(404);
    expect(await wrongOverview.json()).toEqual({ error: "not_found" });
    const wrongDetail = await wrongTenant.app.request(
      `/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
    );
    expect(wrongDetail.status).toBe(404);
    expect(await wrongDetail.json()).toEqual({ error: "not_found" });

    const emptyDemo = makeHarness(makeDemoService({ empty: true }));
    const emptyOverview = await emptyDemo.app.request("/api/demo");
    expect(emptyOverview.status).toBe(404);
    expect(await emptyOverview.json()).toEqual({ error: "not_found" });

    const unknownDetail = await makeHarness().app.request(
      "/api/demo/failures/00000000-0000-4000-8000-000000000099",
    );
    expect(unknownDetail.status).toBe(404);
    expect(await unknownDetail.json()).toEqual({ error: "not_found" });

    const malformedDetail = await makeHarness().app.request(
      "/api/demo/failures/not-a-uuid",
    );
    expect(malformedDetail.status).toBe(404);
  });

  it("returns 405 method_not_allowed for every non-GET demo request", async () => {
    const { app, auth } = makeHarness();
    for (const path of [
      "/api/demo",
      `/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
    ]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const response = await app.request(path, { method });
        expect(response.status, `${method} ${path}`).toBe(405);
        expect(await response.json()).toEqual({ error: "method_not_allowed" });
      }
    }
    expect(auth.verifyCalls).toEqual([]);
  });

  it("keeps session auth on app routes and refuses demo-tenant mutations", async () => {
    const { app, auth, calls } = makeHarness();

    for (const path of ["/api/failures", "/api/instances"]) {
      const response = await app.request(path);
      expect(response.status, path).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
    const unauthMutation = await app.request("/api/instances", {
      method: "POST",
    });
    expect(unauthMutation.status).toBe(401);
    expect(calls.instancesPost).toBe(0);

    const otherRead = await app.request("/api/failures", {
      headers: { cookie: `kintsugi_session=${TOKEN_A}` },
    });
    expect(otherRead.status).toBe(200);
    expect(calls.failures).toBe(1);

    const otherMutation = await app.request("/api/instances", {
      method: "POST",
      headers: { cookie: `kintsugi_session=${TOKEN_A}` },
    });
    expect(otherMutation.status).toBe(200);
    expect(calls.instancesPost).toBe(1);

    const demoMutation = await app.request("/api/instances", {
      method: "POST",
      headers: { cookie: `kintsugi_session=${TOKEN_DEMO}` },
    });
    expect(demoMutation.status).toBe(403);
    expect(await demoMutation.json()).toEqual({ error: "demo_read_only" });
    expect(calls.instancesPost).toBe(1);

    const demoRead = await app.request("/api/failures", {
      headers: { cookie: `kintsugi_session=${TOKEN_DEMO}` },
    });
    expect(demoRead.status).toBe(200);
    expect(calls.failures).toBe(2);

    const publicLogin = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@b.test", password: "secret" }),
    });
    expect(publicLogin.status).toBe(200);
    expect(calls.login).toBe(1);
    expect(auth.verifyCalls).toEqual([TOKEN_A, TOKEN_A, TOKEN_DEMO, TOKEN_DEMO]);
  });
});
