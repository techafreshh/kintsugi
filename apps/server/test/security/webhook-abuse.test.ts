/**
 * Webhook abuse contract (issue #114): forged/missing/legacy secrets return
 * 401 JSON, unknown tokens return 404 JSON, none create capture side effects,
 * and hook bursts over the configured limit return 429 with Retry-After.
 */
import { describe, expect, it } from "vitest";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "@kintsugi/shared";
import { createApp } from "../../src/app.js";
import {
  createWebhookCaptureService,
  loadHookCaptureSettings,
  type CaptureArtifactInput,
  type CaptureArtifactWriter,
  type CaptureClaim,
  type CaptureClaimInput,
  type CaptureEnqueuer,
  type CaptureJob,
  type CaptureRepository,
} from "../../src/capture/index.js";
import {
  createInstanceService,
  type InstanceRecord,
  type InstanceRepository,
  type RotateKeyRecord,
} from "../../src/instances/service.js";
import { loadEncryptionConfig } from "../../src/security/crypto.js";
import {
  FORGED_SECRET,
  INSTANCE_A,
  TENANT_A,
  WEBHOOK_SECRET,
  WEBHOOK_TOKEN,
  createSecurityAuth,
} from "./fixtures.js";

class MemoryInstanceRepository implements InstanceRepository {
  readonly records = new Map<string, InstanceRecord>();

  async listByTenant(tenantId: string): Promise<InstanceRecord[]> {
    return [...this.records.values()].filter(
      (record) => record.tenantId === tenantId,
    );
  }

  async findById(tenantId: string, id: string): Promise<InstanceRecord | null> {
    const record = this.records.get(id);
    return record !== undefined && record.tenantId === tenantId ? record : null;
  }

  async create(input: InstanceRecord): Promise<InstanceRecord> {
    this.records.set(input.id, input);
    return input;
  }

  async updateRotatedKey(
    input: RotateKeyRecord,
  ): Promise<InstanceRecord | null> {
    const existing = this.records.get(input.id);
    if (existing === undefined || existing.tenantId !== input.tenantId) {
      return null;
    }
    const updated: InstanceRecord = {
      ...existing,
      apiKeyEncrypted: input.apiKeyEncrypted,
      encryptionKeyId: input.encryptionKeyId,
      webhookSecretHash: input.webhookSecretHash,
      updatedAt: input.updatedAt,
    };
    this.records.set(input.id, updated);
    return updated;
  }

  async disconnect(
    tenantId: string,
    id: string,
  ): Promise<InstanceRecord | null> {
    const existing = this.records.get(id);
    if (existing === undefined || existing.tenantId !== tenantId) {
      return null;
    }
    const updated: InstanceRecord = {
      ...existing,
      status: "disconnected",
      disconnectedAt: new Date(),
    };
    this.records.set(id, updated);
    return updated;
  }

  async findActiveByWebhookTokenHash(
    tokenHash: string,
  ): Promise<InstanceRecord | null> {
    for (const record of this.records.values()) {
      if (record.status === "active" && record.webhookTokenHash === tokenHash) {
        return record;
      }
    }
    return null;
  }
}

class MemoryCaptureRepository implements CaptureRepository {
  readonly claims: CaptureClaimInput[] = [];
  private readonly rows = new Map<string, string>();

  async recordClaimAudit(): Promise<void> {}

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

  async deleteFailure(_tenantId: string, failureId: string): Promise<void> {
    for (const [key, value] of this.rows) {
      if (value === failureId) this.rows.delete(key);
    }
  }
}

class MemoryArtifacts implements CaptureArtifactWriter {
  readonly files = new Map<string, CaptureArtifactInput>();

  store(input: CaptureArtifactInput): unknown {
    this.files.set(`tenant/${input.tenantId}/${input.id}`, { ...input });
    return { key: `tenant/${input.tenantId}/${input.id}` };
  }

  delete(tenantId: string, id: string): boolean {
    return this.files.delete(`tenant/${tenantId}/${id}`);
  }
}

class MemoryEnqueuer implements CaptureEnqueuer {
  readonly jobs: CaptureJob[] = [];

  async enqueue(job: CaptureJob): Promise<string> {
    this.jobs.push(job);
    return job.failureId;
  }
}

function validHookBody(executionId: string): string {
  return JSON.stringify({
    execution_id: executionId,
    workflow: { id: "wf-security" },
    execution: { error: { message: "boom" } },
  });
}

async function makeHarness(options: { rateLimit?: number } = {}) {
  const instancesRepo = new MemoryInstanceRepository();
  const instances = createInstanceService({
    repository: instancesRepo,
    encryption: loadEncryptionConfig({
      KINTSUGI_ENCRYPTION_KEY: "c".repeat(64),
      KINTSUGI_ENCRYPTION_KEY_ID: "security-test",
    }),
    probe: async () => ({
      ok: true,
      deploymentType: "self_hosted",
      scopes: ["workflows:read"],
      httpStatus: 200,
    }),
    generateId: () => INSTANCE_A,
    generateToken: () => WEBHOOK_TOKEN,
    generateSecret: () => WEBHOOK_SECRET,
    now: () => new Date("2026-03-01T00:00:00.000Z"),
  });
  const created = await instances.create({
    tenantId: TENANT_A,
    label: "Security instance",
    baseUrl: "https://n8n.security.test",
    apiKey: "n8n-security-api-key",
  });
  expect(created.webhookToken).toBe(WEBHOOK_TOKEN);
  expect(created.webhookSecret).toBe(WEBHOOK_SECRET);

  const repository = new MemoryCaptureRepository();
  const artifacts = new MemoryArtifacts();
  const enqueuer = new MemoryEnqueuer();
  let clock = 1_000_000;
  let counter = 0;
  const capture = createWebhookCaptureService({
    authenticateHook: (input) => instances.authenticateHook(input),
    repository,
    artifacts,
    enqueue: enqueuer,
    settings: loadHookCaptureSettings({
      KINTSUGI_HOOK_RATE_LIMIT: String(options.rateLimit ?? 2),
      KINTSUGI_HOOK_RATE_WINDOW_MS: "60000",
      KINTSUGI_HOOK_MAX_BYTES: "4096",
    }),
    now: () => clock,
    generateId: () => `security-failure-${++counter}`,
  });
  const app = createApp({
    auth: createSecurityAuth(),
    instances,
    capture,
  });

  async function postHook(
    token: string,
    body: string,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    return await app.request(`/hooks/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    });
  }

  return {
    app,
    postHook,
    repository,
    artifacts,
    enqueuer,
    advanceClock(ms: number) {
      clock += ms;
    },
  };
}

function expectJsonResponse(res: Response): void {
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(res.headers.get(CONTENT_SECURITY_POLICY_HEADER)).toBe(
    API_CONTENT_SECURITY_POLICY,
  );
}

describe("webhook credential abuse", () => {
  it("rejects a forged x-kintsugi-secret with 401 JSON and no side effects", async () => {
    const { postHook, repository, artifacts, enqueuer } = await makeHarness({
      rateLimit: 100,
    });
    const body = validHookBody("exec-forged");

    const forged = await postHook(WEBHOOK_TOKEN, body, {
      "x-kintsugi-secret": FORGED_SECRET,
    });
    expect(forged.status).toBe(401);
    expectJsonResponse(forged);
    expect(await forged.json()).toEqual({ error: "unauthorized" });

    const oversized = JSON.stringify({
      execution_id: "exec-oversized-forged",
      pad: "x".repeat(5000),
    });
    expect(Buffer.byteLength(oversized)).toBeGreaterThan(4096);
    const oversizedForged = await postHook(WEBHOOK_TOKEN, oversized, {
      "x-kintsugi-secret": FORGED_SECRET,
    });
    expect(oversizedForged.status).toBe(401);
    expect(await oversizedForged.json()).toEqual({ error: "unauthorized" });

    const oversizedMissing = await postHook(WEBHOOK_TOKEN, oversized);
    expect(oversizedMissing.status).toBe(401);
    expect(await oversizedMissing.json()).toEqual({ error: "unauthorized" });

    expect(repository.claims).toHaveLength(0);
    expect(artifacts.files.size).toBe(0);
    expect(enqueuer.jobs).toHaveLength(0);
  });

  it("rejects missing secrets and legacy header spellings with 401 JSON", async () => {
    const { postHook, repository, artifacts, enqueuer } = await makeHarness({
      rateLimit: 100,
    });
    const body = validHookBody("exec-legacy");
    const attempts: Array<Record<string, string>> = [
      {},
      { "x-kintsugi-secret": "   " },
      { "x-webhook-secret": WEBHOOK_SECRET },
      { "x-kintsugi-webhook-secret": WEBHOOK_SECRET },
      { authorization: `Bearer ${WEBHOOK_SECRET}` },
    ];

    for (const headers of attempts) {
      const res = await postHook(WEBHOOK_TOKEN, body, headers);
      expect(res.status, JSON.stringify(headers)).toBe(401);
      expectJsonResponse(res);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    expect(repository.claims).toHaveLength(0);
    expect(artifacts.files.size).toBe(0);
    expect(enqueuer.jobs).toHaveLength(0);
  });

  it("returns 404 JSON for an unknown webhook token without side effects", async () => {
    const { postHook, repository, artifacts, enqueuer } = await makeHarness({
      rateLimit: 100,
    });
    const res = await postHook(
      "whk_unknown_security_token",
      validHookBody("exec-unknown"),
      { "x-kintsugi-secret": WEBHOOK_SECRET },
    );
    expect(res.status).toBe(404);
    expectJsonResponse(res);
    expect(await res.json()).toEqual({ error: "not_found" });

    const oversized = JSON.stringify({
      execution_id: "exec-oversized-unknown",
      pad: "x".repeat(5000),
    });
    expect(Buffer.byteLength(oversized)).toBeGreaterThan(4096);
    const oversizedUnknown = await postHook(
      "whk_unknown_security_token",
      oversized,
      { "x-kintsugi-secret": WEBHOOK_SECRET },
    );
    expect(oversizedUnknown.status).toBe(404);
    expect(await oversizedUnknown.json()).toEqual({ error: "not_found" });

    expect(repository.claims).toHaveLength(0);
    expect(artifacts.files.size).toBe(0);
    expect(enqueuer.jobs).toHaveLength(0);
  });
});

describe("webhook rate limiting", () => {
  it("throttles forged attempts separately from the authenticated burst", async () => {
    const { postHook, repository, artifacts, enqueuer, advanceClock } =
      await makeHarness();
    const authHeaders = { "x-kintsugi-secret": WEBHOOK_SECRET };

    for (let index = 0; index < 2; index += 1) {
      const forged = await postHook(
        WEBHOOK_TOKEN,
        validHookBody(`exec-forged-${index}`),
        { "x-kintsugi-secret": FORGED_SECRET },
      );
      expect(forged.status).toBe(401);
    }
    const forgedLimited = await postHook(
      WEBHOOK_TOKEN,
      validHookBody("exec-forged-2"),
      { "x-kintsugi-secret": FORGED_SECRET },
    );
    expect(forgedLimited.status).toBe(429);
    expectJsonResponse(forgedLimited);
    expect(forgedLimited.headers.get("retry-after")).toBe("60");
    expect(await forgedLimited.json()).toEqual({ error: "rate_limited" });

    const first = await postHook(
      WEBHOOK_TOKEN,
      validHookBody("exec-rate-1"),
      authHeaders,
    );
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      ok: true,
      failure_id: "security-failure-1",
      created: true,
    });

    const second = await postHook(
      WEBHOOK_TOKEN,
      validHookBody("exec-rate-2"),
      authHeaders,
    );
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({
      ok: true,
      failure_id: "security-failure-2",
      created: true,
    });

    const limited = await postHook(
      WEBHOOK_TOKEN,
      validHookBody("exec-rate-3"),
      authHeaders,
    );
    expect(limited.status).toBe(429);
    expectJsonResponse(limited);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(await limited.json()).toEqual({ error: "rate_limited" });
    expect(repository.claims).toHaveLength(2);
    expect(artifacts.files.size).toBe(2);
    expect(enqueuer.jobs).toHaveLength(2);

    advanceClock(60_000);
    const afterWindow = await postHook(
      WEBHOOK_TOKEN,
      validHookBody("exec-rate-4"),
      authHeaders,
    );
    expect(afterWindow.status).toBe(200);
    expect(await afterWindow.json()).toEqual({
      ok: true,
      failure_id: "security-failure-3",
      created: true,
    });
    expect(enqueuer.jobs).toHaveLength(3);
  });
});
