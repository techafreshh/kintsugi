import { describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";
import { createApp } from "../apps/server/src/app.js";
import type { AuthService } from "../apps/server/src/auth/service.js";
import {
  createCaptureEnqueuer,
  createWebhookCaptureService,
  extractExecutionId,
  extractWorkflowId,
  loadHookCaptureSettings,
  DEFAULT_HOOK_RATE_LIMIT,
  DEFAULT_HOOK_RATE_WINDOW_MS,
  DEFAULT_MAX_PAYLOAD_BYTES,
  HOOK_MAX_BYTES_ENV,
  HOOK_RATE_LIMIT_ENV,
  HOOK_RATE_WINDOW_MS_ENV,
  type CaptureArtifactInput,
  type CaptureArtifactWriter,
  type CaptureClaim,
  type CaptureClaimAudit,
  type CaptureClaimInput,
  type CaptureEnqueuer,
  type CaptureHookAuthenticator,
  type CaptureJob,
  type CaptureRepository,
  type HookCaptureSettings,
} from "../apps/server/src/capture/index.js";
import type { InstanceService } from "../apps/server/src/instances/service.js";
import { CAPTURE_QUEUE } from "../apps/server/src/queue/contracts.js";
import type { JobQueue } from "../apps/server/src/queue/index.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const INSTANCE_A = "33333333-3333-4333-8333-333333333333";
const INSTANCE_B = "44444444-4444-4444-8444-444444444444";
const TOKEN = "whk_capture-token";
const TOKEN_B = "whk_capture-token-b";
const SECRET = "whs_capture-secret";
const SAME_SECRET = SECRET;

const authStub: AuthService = {
  async login() {
    return null;
  },
  async verifySession() {
    return null;
  },
  async logout() {},
};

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
    return { status: "not_found" };
  },
};

class MemoryCaptureRepository implements CaptureRepository {
  claims: CaptureClaimInput[] = [];
  audits: Array<{ tenantId: string; audit: CaptureClaimAudit }> = [];
  deleted: string[] = [];
  failAudit = false;
  private readonly rows = new Map<string, string>();

  get size(): number {
    return this.rows.size;
  }

  async claim(input: CaptureClaimInput): Promise<CaptureClaim> {
    this.claims.push(input);
    const key = `${input.instanceId}:${input.executionId}`;
    const existing = this.rows.get(key);
    if (existing !== undefined) {
      return { created: false, failureId: existing };
    }
    this.rows.set(key, input.failureId);
    return { created: true, failureId: input.failureId };
  }

  async recordClaimAudit(
    tenantId: string,
    audit: CaptureClaimAudit,
  ): Promise<void> {
    if (this.failAudit) throw new Error("audit failed");
    this.audits.push({ tenantId, audit });
  }

  async deleteFailure(tenantId: string, failureId: string): Promise<void> {
    this.deleted.push(`${tenantId}:${failureId}`);
    for (const [key, value] of this.rows) {
      if (value === failureId) this.rows.delete(key);
    }
  }
}

class MemoryArtifacts implements CaptureArtifactWriter {
  readonly files = new Map<
    string,
    { tenantId: string; id: string; data: string; contentType: string }
  >();
  failStore = false;
  failDelete = false;

  store(input: CaptureArtifactInput): unknown {
    if (this.failStore) throw new Error("artifact store failed");
    const key = `tenant/${input.tenantId}/${input.id}`;
    this.files.set(key, { ...input });
    return { key };
  }

  delete(tenantId: string, id: string): boolean {
    if (this.failDelete) throw new Error("artifact delete failed");
    return this.files.delete(`tenant/${tenantId}/${id}`);
  }
}

class FakeEnqueuer implements CaptureEnqueuer {
  readonly jobs: CaptureJob[] = [];
  fail = false;

  async enqueue(job: CaptureJob): Promise<string> {
    if (this.fail) throw new Error("enqueue failed");
    this.jobs.push(job);
    return job.failureId;
  }
}

function defaultHookAuth(): CaptureHookAuthenticator {
  return async ({ token, secret }) => {
    const knownToken =
      token === TOKEN ? { id: INSTANCE_A, tenantId: TENANT_A } : null;
    if (knownToken === null) return { status: "not_found" };
    if (secret !== SECRET) return { status: "unauthorized" };
    return { status: "ok", instance: knownToken };
  };
}

interface HarnessOptions {
  settings?: HookCaptureSettings;
  authenticateHook?: CaptureHookAuthenticator;
  now?: () => number;
  generateId?: () => string;
}

function makeHarness(options: HarnessOptions = {}) {
  const repository = new MemoryCaptureRepository();
  const artifacts = new MemoryArtifacts();
  const enqueuer = new FakeEnqueuer();
  let counter = 0;
  const service = createWebhookCaptureService({
    authenticateHook: options.authenticateHook ?? defaultHookAuth(),
    repository,
    artifacts,
    enqueue: enqueuer,
    settings: options.settings ?? loadHookCaptureSettings({}),
    now: options.now,
    generateId: options.generateId ?? (() => `failure-${++counter}`),
  });
  const app = createApp({
    auth: authStub,
    instances: instancesStub,
    capture: service,
  });
  return { app, service, repository, artifacts, enqueuer };
}

function postHook(
  app: ReturnType<typeof createApp>,
  path: string,
  body: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    }),
  );
}

function expectJsonHeaders(res: Response): void {
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
    API_CONTENT_SECURITY_POLICY,
  );
}

describe("capture hook settings", () => {
  it("uses defaults for blank or invalid values and accepts positive integers", () => {
    expect(loadHookCaptureSettings({})).toEqual({
      maxPayloadBytes: DEFAULT_MAX_PAYLOAD_BYTES,
      rateLimit: DEFAULT_HOOK_RATE_LIMIT,
      rateWindowMs: DEFAULT_HOOK_RATE_WINDOW_MS,
    });
    expect(
      loadHookCaptureSettings({
        [HOOK_MAX_BYTES_ENV]: " 2048 ",
        [HOOK_RATE_LIMIT_ENV]: " 5 ",
        [HOOK_RATE_WINDOW_MS_ENV]: " 1500 ",
      }),
    ).toEqual({ maxPayloadBytes: 2048, rateLimit: 5, rateWindowMs: 1500 });
    expect(
      loadHookCaptureSettings({
        [HOOK_MAX_BYTES_ENV]: "0",
        [HOOK_RATE_LIMIT_ENV]: "-3",
        [HOOK_RATE_WINDOW_MS_ENV]: "1.5",
      }),
    ).toEqual({
      maxPayloadBytes: DEFAULT_MAX_PAYLOAD_BYTES,
      rateLimit: DEFAULT_HOOK_RATE_LIMIT,
      rateWindowMs: DEFAULT_HOOK_RATE_WINDOW_MS,
    });
    expect(
      loadHookCaptureSettings({
        [HOOK_MAX_BYTES_ENV]: "   ",
        [HOOK_RATE_LIMIT_ENV]: "nope",
        [HOOK_RATE_WINDOW_MS_ENV]: "Infinity",
      }),
    ).toEqual({
      maxPayloadBytes: DEFAULT_MAX_PAYLOAD_BYTES,
      rateLimit: DEFAULT_HOOK_RATE_LIMIT,
      rateWindowMs: DEFAULT_HOOK_RATE_WINDOW_MS,
    });
  });
});

describe("execution id extraction", () => {
  it("accepts flat, nested execution, body/data, numeric, and id fallbacks", () => {
    expect(extractExecutionId({ execution_id: "  e1  " })).toBe("e1");
    expect(extractExecutionId({ executionId: "e2" })).toBe("e2");
    expect(extractExecutionId({ execution: { id: "e3" } })).toBe("e3");
    expect(extractExecutionId({ execution: { id: 42 } })).toBe("42");
    expect(extractExecutionId({ body: { execution_id: "e4" } })).toBe("e4");
    expect(extractExecutionId({ data: { executionId: "e5" } })).toBe("e5");
    expect(extractExecutionId({ body: { execution: { id: "e6" } } })).toBe(
      "e6",
    );
    expect(extractExecutionId({ id: "e7" })).toBe("e7");
    expect(extractExecutionId({ id: 0 })).toBe("0");
    expect(
      extractExecutionId({ execution_id: "flat", execution: { id: "nested" } }),
    ).toBe("flat");
  });

  it("rejects missing, empty, and non-object payloads", () => {
    expect(extractExecutionId({})).toBeNull();
    expect(extractExecutionId({ execution_id: "   " })).toBeNull();
    expect(extractExecutionId({ execution: {} })).toBeNull();
    expect(extractExecutionId({ id: true })).toBeNull();
    expect(extractExecutionId([])).toBeNull();
    expect(extractExecutionId(null)).toBeNull();
    expect(extractExecutionId("e1")).toBeNull();
  });

  it("extracts an optional workflow id from flat or nested workflow shapes", () => {
    expect(extractWorkflowId({ workflow: { id: "wf-1" } })).toBe("wf-1");
    expect(extractWorkflowId({ workflowId: "wf-2" })).toBe("wf-2");
    expect(extractWorkflowId({ body: { workflow: { id: 7 } } })).toBe("7");
    expect(extractWorkflowId({})).toBeNull();
  });
});

describe("webhook capture route", () => {
  it("captures a valid Error Trigger POST with raw artifact and one queued job", async () => {
    const { app, repository, artifacts, enqueuer } = makeHarness();
    const rawBody = JSON.stringify({
      execution_id: "exec-1",
      workflow: { id: "wf-1" },
      execution: { error: { message: "boom" } },
    });

    const res = await postHook(app, `/hooks/${TOKEN}`, rawBody, {
      "x-kintsugi-secret": `  ${SECRET}  `,
    });
    expect(res.status).toBe(200);
    expectJsonHeaders(res);
    expect(await res.json()).toEqual({
      ok: true,
      failure_id: "failure-1",
      created: true,
    });

    const artifactKey = `tenant/${TENANT_A}/failure-1`;
    expect(repository.claims).toHaveLength(1);
    expect(repository.claims[0]).toMatchObject({
      failureId: "failure-1",
      tenantId: TENANT_A,
      instanceId: INSTANCE_A,
      executionId: "exec-1",
      artifactKey,
      payload: JSON.parse(rawBody),
      workflowId: "wf-1",
      errorMessage: "boom",
    });
    expect(repository.audits).toEqual([
      {
        tenantId: TENANT_A,
        audit: {
          actor: "webhook",
          action: "failure_captured",
          payload: {
            action: "capture_failure",
            event: "failure_captured",
            stage: "capture",
            actor: "webhook",
            source: "webhook",
            failure_id: "failure-1",
            instance_id: INSTANCE_A,
            execution_id: "exec-1",
            workflow_id: "wf-1",
          },
        },
      },
    ]);
    const serializedAudit = JSON.stringify(repository.audits[0]?.audit);
    expect(serializedAudit).not.toContain(SECRET);
    expect(serializedAudit).not.toContain(TOKEN);
    expect(artifacts.files.get(artifactKey)).toEqual({
      tenantId: TENANT_A,
      id: "failure-1",
      data: rawBody,
      contentType: "application/json",
    });
    expect(enqueuer.jobs).toEqual([
      {
        failureId: "failure-1",
        tenantId: TENANT_A,
        instanceId: INSTANCE_A,
        executionId: "exec-1",
        artifactId: "failure-1",
        artifactKey,
        workflowId: "wf-1",
      },
    ]);
  });

  it("returns 200 created:false on duplicate (instance_id, execution_id) without new work", async () => {
    const { app, repository, artifacts, enqueuer } = makeHarness();
    const rawBody = JSON.stringify({ execution_id: "exec-dup" });

    const first = await postHook(app, `/hooks/${TOKEN}`, rawBody, {
      "x-kintsugi-secret": SECRET,
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      ok: true,
      failure_id: "failure-1",
      created: true,
    });

    const second = await postHook(
      app,
      `/hooks/${TOKEN}`,
      JSON.stringify({ execution_id: "exec-dup", retry: true }),
      { "x-kintsugi-secret": SECRET },
    );
    expect(second.status).toBe(200);
    expectJsonHeaders(second);
    expect(await second.json()).toEqual({
      ok: true,
      failure_id: "failure-1",
      created: false,
    });

    expect(repository.claims).toHaveLength(2);
    expect(repository.audits).toHaveLength(1);
    expect(artifacts.files.size).toBe(1);
    expect(artifacts.files.get(`tenant/${TENANT_A}/failure-1`)?.data).toBe(
      rawBody,
    );
    expect(enqueuer.jobs).toHaveLength(1);
  });

  it("rejects malformed JSON and invalid payload shapes with 400", async () => {
    const { app, repository, artifacts, enqueuer } = makeHarness();
    const bodies = [
      "{",
      "",
      "[]",
      "null",
      '"text"',
      JSON.stringify({}),
      JSON.stringify({ execution_id: "   " }),
      JSON.stringify({ execution: {} }),
    ];
    for (const body of bodies) {
      const res = await postHook(app, `/hooks/${TOKEN}`, body, {
        "x-kintsugi-secret": SECRET,
      });
      expect(res.status, body).toBe(400);
      expectJsonHeaders(res);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }
    expect(repository.claims).toHaveLength(0);
    expect(repository.audits).toHaveLength(0);
    expect(artifacts.files.size).toBe(0);
    expect(enqueuer.jobs).toHaveLength(0);
  });

  it("rejects wrong, missing, and legacy-header secrets with 401 and unknown tokens with 404", async () => {
    const { app, repository } = makeHarness();
    const rawBody = JSON.stringify({ execution_id: "exec-auth" });

    const wrong = await postHook(app, `/hooks/${TOKEN}`, rawBody, {
      "x-kintsugi-secret": "wrong-secret",
    });
    expect(wrong.status).toBe(401);
    expectJsonHeaders(wrong);
    expect(await wrong.json()).toEqual({ error: "unauthorized" });

    const legacyHeaderCases: Array<Record<string, string>> = [
      {},
      { "x-webhook-secret": SECRET },
      { "x-kintsugi-webhook-secret": SECRET },
      { authorization: `Bearer ${SECRET}` },
    ];
    for (const headers of legacyHeaderCases) {
      const res = await postHook(app, `/hooks/${TOKEN}`, rawBody, headers);
      expect(res.status, JSON.stringify(headers)).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }

    const unknown = await postHook(app, "/hooks/whk_unknown", rawBody, {
      "x-kintsugi-secret": SECRET,
    });
    expect(unknown.status).toBe(404);
    expectJsonHeaders(unknown);
    expect(await unknown.json()).toEqual({ error: "not_found" });

    const unknownMalformed = await postHook(app, "/hooks/whk_unknown", "{", {
      "x-kintsugi-secret": SECRET,
    });
    expect(unknownMalformed.status).toBe(404);
    expect(await unknownMalformed.json()).toEqual({ error: "not_found" });
    expect(repository.claims).toHaveLength(0);
  });

  it("enforces the payload cap with 413 in the route and the service", async () => {
    const settings: HookCaptureSettings = {
      maxPayloadBytes: 64,
      rateLimit: 100,
      rateWindowMs: 60_000,
    };
    const { app, service, repository, artifacts, enqueuer } =
      makeHarness({ settings });
    const rawBody = JSON.stringify({
      execution_id: "exec-large",
      pad: "x".repeat(100),
    });
    expect(Buffer.byteLength(rawBody)).toBeGreaterThan(settings.maxPayloadBytes);

    const res = await postHook(app, `/hooks/${TOKEN}`, rawBody, {
      "x-kintsugi-secret": SECRET,
    });
    expect(res.status).toBe(413);
    expectJsonHeaders(res);
    expect(await res.json()).toEqual({ error: "payload_too_large" });

    const direct = await service.capture({
      token: TOKEN,
      secret: SECRET,
      rawBody,
    });
    expect(direct).toEqual({ status: "payload_too_large" });
    expect(repository.claims).toHaveLength(0);
    expect(artifacts.files.size).toBe(0);
    expect(enqueuer.jobs).toHaveLength(0);
  });

  it("applies a per-instance fixed-window rate limit with 429 and Retry-After", async () => {
    let clock = 1_000_000;
    const settings: HookCaptureSettings = {
      maxPayloadBytes: DEFAULT_MAX_PAYLOAD_BYTES,
      rateLimit: 2,
      rateWindowMs: 60_000,
    };
    const authenticateHook: CaptureHookAuthenticator = async ({
      token,
      secret,
    }) => {
      if (secret !== SAME_SECRET) return { status: "unauthorized" };
      if (token === TOKEN) {
        return { status: "ok", instance: { id: INSTANCE_A, tenantId: TENANT_A } };
      }
      if (token === TOKEN_B) {
        return { status: "ok", instance: { id: INSTANCE_B, tenantId: TENANT_B } };
      }
      return { status: "not_found" };
    };
    const { app, repository } = makeHarness({
      settings,
      authenticateHook,
      now: () => clock,
    });

    for (const executionId of ["exec-r1", "exec-r2"]) {
      const res = await postHook(
        app,
        `/hooks/${TOKEN}`,
        JSON.stringify({ execution_id: executionId }),
        { "x-kintsugi-secret": SECRET },
      );
      expect(res.status).toBe(200);
    }

    const limited = await postHook(
      app,
      `/hooks/${TOKEN}`,
      JSON.stringify({ execution_id: "exec-r3" }),
      { "x-kintsugi-secret": SECRET },
    );
    expect(limited.status).toBe(429);
    expectJsonHeaders(limited);
    expect(limited.headers.get("Retry-After")).toBe("60");
    expect(await limited.json()).toEqual({ error: "rate_limited" });

    const otherInstance = await postHook(
      app,
      `/hooks/${TOKEN_B}`,
      JSON.stringify({ execution_id: "exec-r1" }),
      { "x-kintsugi-secret": SECRET },
    );
    expect(otherInstance.status).toBe(200);
    expect(repository.claims).toHaveLength(3);

    clock += 60_000;
    const afterWindow = await postHook(
      app,
      `/hooks/${TOKEN}`,
      JSON.stringify({ execution_id: "exec-r4" }),
      { "x-kintsugi-secret": SECRET },
    );
    expect(afterWindow.status).toBe(200);
    expect(repository.claims).toHaveLength(4);
  });

  it("compensates artifact and enqueue failures so a retry can capture", async () => {
    const { app, repository, artifacts, enqueuer } = makeHarness();
    const body = JSON.stringify({ execution_id: "exec-compensate" });

    artifacts.failStore = true;
    const storeFailed = await postHook(app, `/hooks/${TOKEN}`, body, {
      "x-kintsugi-secret": SECRET,
    });
    expect(storeFailed.status).toBe(500);
    expect(await storeFailed.json()).toEqual({ error: "internal_error" });
    expect(repository.deleted).toEqual([`${TENANT_A}:failure-1`]);
    expect(repository.size).toBe(0);
    expect(repository.audits).toHaveLength(0);
    expect(enqueuer.jobs).toHaveLength(0);

    artifacts.failStore = false;
    enqueuer.fail = true;
    const enqueueFailed = await postHook(app, `/hooks/${TOKEN}`, body, {
      "x-kintsugi-secret": SECRET,
    });
    expect(enqueueFailed.status).toBe(500);
    expect(artifacts.files.size).toBe(0);
    expect(repository.deleted).toContain(`${TENANT_A}:failure-2`);
    expect(repository.size).toBe(0);
    expect(repository.audits).toHaveLength(0);

    enqueuer.fail = false;
    const retried = await postHook(app, `/hooks/${TOKEN}`, body, {
      "x-kintsugi-secret": SECRET,
    });
    expect(retried.status).toBe(200);
    expect(await retried.json()).toEqual({
      ok: true,
      failure_id: "failure-3",
      created: true,
    });
    expect(artifacts.files.size).toBe(1);
    expect(enqueuer.jobs).toHaveLength(1);
    expect(repository.audits).toHaveLength(1);
    expect(repository.audits[0]).toMatchObject({
      tenantId: TENANT_A,
      audit: {
        actor: "webhook",
        action: "failure_captured",
        payload: {
          failure_id: "failure-3",
          instance_id: INSTANCE_A,
          execution_id: "exec-compensate",
          workflow_id: null,
        },
      },
    });
  });

  it("keeps a durable capture when the best-effort claim audit append fails", async () => {
    const { app, repository, artifacts, enqueuer } = makeHarness();
    repository.failAudit = true;
    const res = await postHook(
      app,
      `/hooks/${TOKEN}`,
      JSON.stringify({ execution_id: "exec-audit-failure" }),
      { "x-kintsugi-secret": SECRET },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      failure_id: "failure-1",
      created: true,
    });
    expect(repository.size).toBe(1);
    expect(repository.deleted).toHaveLength(0);
    expect(repository.audits).toHaveLength(0);
    expect(artifacts.files.size).toBe(1);
    expect(enqueuer.jobs).toHaveLength(1);
  });

  it("authenticates before reading or capping oversized and declared-oversize bodies", async () => {
    const settings: HookCaptureSettings = {
      maxPayloadBytes: 64,
      rateLimit: 100,
      rateWindowMs: 60_000,
    };
    const { app, repository, artifacts, enqueuer } = makeHarness({ settings });
    const oversized = JSON.stringify({
      execution_id: "exec-unauth-large",
      pad: "x".repeat(200),
    });
    expect(Buffer.byteLength(oversized)).toBeGreaterThan(
      settings.maxPayloadBytes,
    );

    const wrong = await postHook(app, `/hooks/${TOKEN}`, oversized, {
      "x-kintsugi-secret": "wrong-secret",
    });
    expect(wrong.status).toBe(401);
    expectJsonHeaders(wrong);
    expect(await wrong.json()).toEqual({ error: "unauthorized" });

    const missing = await postHook(app, `/hooks/${TOKEN}`, oversized);
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ error: "unauthorized" });

    const unknown = await postHook(app, "/hooks/whk_unknown", oversized, {
      "x-kintsugi-secret": SECRET,
    });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "not_found" });

    const declared = await postHook(
      app,
      `/hooks/${TOKEN}`,
      JSON.stringify({ execution_id: "exec-declared" }),
      {
        "x-kintsugi-secret": "wrong-secret",
        "content-length": "999999",
      },
    );
    expect(declared.status).toBe(401);
    expect(await declared.json()).toEqual({ error: "unauthorized" });

    const authenticatedDeclared = await postHook(
      app,
      `/hooks/${TOKEN}`,
      JSON.stringify({ execution_id: "exec-declared-ok" }),
      {
        "x-kintsugi-secret": SECRET,
        "content-length": "999999",
      },
    );
    expect(authenticatedDeclared.status).toBe(413);
    expect(await authenticatedDeclared.json()).toEqual({
      error: "payload_too_large",
    });

    const authenticatedOversize = await postHook(
      app,
      `/hooks/${TOKEN}`,
      oversized,
      { "x-kintsugi-secret": SECRET },
    );
    expect(authenticatedOversize.status).toBe(413);
    expectJsonHeaders(authenticatedOversize);
    expect(await authenticatedOversize.json()).toEqual({
      error: "payload_too_large",
    });

    expect(repository.claims).toHaveLength(0);
    expect(artifacts.files.size).toBe(0);
    expect(enqueuer.jobs).toHaveLength(0);
  });

  it("does not pull the request stream when authentication fails", async () => {
    const { app, repository } = makeHarness();
    const rawBody = JSON.stringify({ execution_id: "exec-stream" });
    const encoder = new TextEncoder();

    async function postStream(secret: string | null): Promise<{
      status: number;
      pulls: number;
      body: unknown;
    }> {
      let pulls = 0;
      let sent = false;
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            pulls += 1;
            if (!sent) {
              sent = true;
              controller.enqueue(encoder.encode(rawBody));
            } else {
              controller.close();
            }
          },
        },
        // Avoid the Request constructor's eager first pull so the counter
        // measures consumption by the route rather than transport buffering.
        { highWaterMark: 0 },
      );
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      if (secret !== null) headers["x-kintsugi-secret"] = secret;
      const request = new Request(`http://localhost/hooks/${TOKEN}`, {
        method: "POST",
        headers,
        body: stream,
        duplex: "half",
      } as RequestInit & { duplex: "half" });
      const res = await app.request(request);
      return { status: res.status, pulls, body: await res.json() };
    }

    const unauthorized = await postStream("wrong-secret");
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.body).toEqual({ error: "unauthorized" });
    expect(unauthorized.pulls).toBe(0);

    const ok = await postStream(SECRET);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({
      ok: true,
      failure_id: "failure-1",
      created: true,
    });
    expect(ok.pulls).toBeGreaterThan(0);
    expect(repository.claims).toHaveLength(1);
  });

  it("throttles failed authentication separately from the authenticated instance budget", async () => {
    let clock = 1_000_000;
    const settings: HookCaptureSettings = {
      maxPayloadBytes: DEFAULT_MAX_PAYLOAD_BYTES,
      rateLimit: 2,
      rateWindowMs: 60_000,
    };
    const { app, repository } = makeHarness({ settings, now: () => clock });
    const body = (id: string) => JSON.stringify({ execution_id: id });

    for (const id of ["exec-forged-1", "exec-forged-2"]) {
      const res = await postHook(app, `/hooks/${TOKEN}`, body(id), {
        "x-kintsugi-secret": "wrong-secret",
      });
      expect(res.status).toBe(401);
    }
    const forgedLimited = await postHook(
      app,
      `/hooks/${TOKEN}`,
      body("exec-forged-3"),
      { "x-kintsugi-secret": "wrong-secret" },
    );
    expect(forgedLimited.status).toBe(429);
    expect(forgedLimited.headers.get("Retry-After")).toBe("60");
    expect(await forgedLimited.json()).toEqual({ error: "rate_limited" });

    for (const id of ["exec-unknown-1", "exec-unknown-2"]) {
      const res = await postHook(app, "/hooks/whk_unknown", body(id), {
        "x-kintsugi-secret": SECRET,
      });
      expect(res.status).toBe(404);
    }
    const unknownLimited = await postHook(
      app,
      "/hooks/whk_unknown",
      body("exec-unknown-3"),
      { "x-kintsugi-secret": SECRET },
    );
    expect(unknownLimited.status).toBe(429);
    expect(unknownLimited.headers.get("Retry-After")).toBe("60");
    expect(await unknownLimited.json()).toEqual({ error: "rate_limited" });

    for (const id of ["exec-ok-1", "exec-ok-2"]) {
      const res = await postHook(app, `/hooks/${TOKEN}`, body(id), {
        "x-kintsugi-secret": SECRET,
      });
      expect(res.status).toBe(200);
    }
    const instanceLimited = await postHook(
      app,
      `/hooks/${TOKEN}`,
      body("exec-ok-3"),
      { "x-kintsugi-secret": SECRET },
    );
    expect(instanceLimited.status).toBe(429);
    expect(instanceLimited.headers.get("Retry-After")).toBe("60");
    expect(await instanceLimited.json()).toEqual({ error: "rate_limited" });
    expect(repository.claims).toHaveLength(2);

    clock += 60_000;
    const forgedAfterWindow = await postHook(
      app,
      `/hooks/${TOKEN}`,
      body("exec-forged-4"),
      { "x-kintsugi-secret": "wrong-secret" },
    );
    expect(forgedAfterWindow.status).toBe(401);
    const okAfterWindow = await postHook(
      app,
      `/hooks/${TOKEN}`,
      body("exec-ok-4"),
      { "x-kintsugi-secret": SECRET },
    );
    expect(okAfterWindow.status).toBe(200);
    expect(repository.claims).toHaveLength(3);
  });

  it("shares one failed-auth bucket per client IP across rotated unknown tokens", async () => {
    const settings: HookCaptureSettings = {
      maxPayloadBytes: DEFAULT_MAX_PAYLOAD_BYTES,
      rateLimit: 2,
      rateWindowMs: 60_000,
    };
    const { service, repository } = makeHarness({ settings });
    const body = JSON.stringify({ execution_id: "exec-ip" });

    const first = await service.capture({
      token: "whk_rotated_1",
      secret: SECRET,
      clientIp: "203.0.113.7",
      rawBody: body,
    });
    expect(first).toEqual({ status: "not_found" });
    const second = await service.capture({
      token: "whk_rotated_2",
      secret: SECRET,
      clientIp: "203.0.113.7",
      rawBody: body,
    });
    expect(second).toEqual({ status: "not_found" });
    const third = await service.capture({
      token: "whk_rotated_3",
      secret: SECRET,
      clientIp: "203.0.113.7",
      rawBody: body,
    });
    expect(third).toEqual({ status: "rate_limited", retryAfterSeconds: 60 });

    const otherIp = await service.capture({
      token: "whk_rotated_4",
      secret: SECRET,
      clientIp: "203.0.113.8",
      rawBody: body,
    });
    expect(otherIp).toEqual({ status: "not_found" });

    const authenticated = await service.capture({
      token: TOKEN,
      secret: SECRET,
      clientIp: "203.0.113.7",
      rawBody: JSON.stringify({ execution_id: "exec-ip-auth" }),
    });
    expect(authenticated.status).toBe("ok");
    expect(repository.claims).toHaveLength(1);
  });
});

describe("capture enqueuer adapter", () => {
  it("starts the queue once and enqueues capture under failure_id:capture:0", async () => {
    const enqueued: unknown[] = [];
    let starts = 0;
    const queue = {
      async start() {
        starts += 1;
      },
      async enqueue(input: unknown) {
        enqueued.push(input);
        return "job-id";
      },
    } as unknown as JobQueue;
    const enqueuer = createCaptureEnqueuer(queue);
    const job: CaptureJob = {
      failureId: "failure-9",
      tenantId: TENANT_A,
      instanceId: INSTANCE_A,
      executionId: "exec-9",
      artifactId: "failure-9",
      artifactKey: `tenant/${TENANT_A}/failure-9`,
    };

    await enqueuer.enqueue(job);
    await enqueuer.enqueue({ ...job, workflowId: "wf-9" });

    expect(starts).toBe(1);
    expect(enqueued).toHaveLength(2);
    expect(enqueued[0]).toEqual({
      queue: CAPTURE_QUEUE,
      failureId: "failure-9",
      stage: "capture",
      attempt: 0,
      data: {
        failureId: "failure-9",
        tenantId: TENANT_A,
        instanceId: INSTANCE_A,
        executionId: "exec-9",
        artifactId: "failure-9",
        artifactKey: `tenant/${TENANT_A}/failure-9`,
      },
    });
    expect(enqueued[1]).toMatchObject({
      queue: CAPTURE_QUEUE,
      failureId: "failure-9",
      stage: "capture",
      attempt: 0,
      data: { workflowId: "wf-9" },
    });
  });
});
