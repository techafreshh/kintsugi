import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  isLegacyPlaceholderScopes,
  normalizeInstanceScopes,
} from "@kintsugi/shared";
import { serializeInstance } from "../apps/server/src/api/instances.js";
import { probeInstance } from "../apps/server/src/instances/health.js";
import {
  createInstanceService,
  type InstanceRecord,
  type InstanceRepository,
  type RotateKeyRecord,
} from "../apps/server/src/instances/service.js";
import {
  hashWebhookSecret,
  hashWebhookToken,
  loadEncryptionConfig,
} from "../apps/server/src/security/crypto.js";

/**
 * Legacy placeholder scope cleanup (issue #448): shared predicate/normalizer,
 * probe/service/serializer boundary normalization, and the 0021 SQL contract.
 */

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const LEGACY_ID = "33333333-3333-4333-8333-333333333331";
const SINGLE_ID = "33333333-3333-4333-8333-333333333332";
const MULTI_ID = "33333333-3333-4333-8333-333333333333";
const CREATED_ID = "33333333-3333-4333-8333-333333333334";
const CREATED_AT = new Date("2026-01-02T03:04:05.000Z");

const encryption = loadEncryptionConfig({
  KINTSUGI_ENCRYPTION_KEY: "a".repeat(64),
  KINTSUGI_ENCRYPTION_KEY_ID: "scope-test-kid",
});

function makeRecord(
  id: string,
  scopes: string[],
  overrides: Partial<InstanceRecord> = {},
): InstanceRecord {
  return {
    id,
    tenantId: TENANT_A,
    label: "Scope instance",
    baseUrl: "https://n8n.example.test",
    status: "active",
    apiKeyEncrypted: null,
    encryptionKeyId: null,
    webhookTokenHash: null,
    webhookSecretHash: null,
    deploymentType: "self_hosted",
    scopes,
    healthStatus: "healthy",
    lastCheckedAt: CREATED_AT,
    disconnectedAt: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

function copyRecord(record: InstanceRecord): InstanceRecord {
  return { ...record, scopes: [...record.scopes] };
}

class MemoryInstanceRepository implements InstanceRepository {
  rows = new Map<string, InstanceRecord>();

  async listByTenant(tenantId: string): Promise<InstanceRecord[]> {
    return [...this.rows.values()]
      .filter((record) => record.tenantId === tenantId)
      .map(copyRecord);
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<InstanceRecord | null> {
    const record = this.rows.get(id);
    if (record === undefined || record.tenantId !== tenantId) return null;
    return copyRecord(record);
  }

  async create(input: InstanceRecord): Promise<InstanceRecord> {
    const stored = copyRecord(input);
    this.rows.set(stored.id, stored);
    return copyRecord(stored);
  }

  async updateRotatedKey(
    input: RotateKeyRecord,
  ): Promise<InstanceRecord | null> {
    const existing = this.rows.get(input.id);
    if (existing === undefined) return null;
    const updated: InstanceRecord = {
      ...existing,
      apiKeyEncrypted: input.apiKeyEncrypted,
      encryptionKeyId: input.encryptionKeyId,
      webhookSecretHash: input.webhookSecretHash,
      updatedAt: input.updatedAt,
    };
    this.rows.set(updated.id, updated);
    return copyRecord(updated);
  }

  async disconnect(
    tenantId: string,
    id: string,
    at: Date,
  ): Promise<InstanceRecord | null> {
    const existing = this.rows.get(id);
    if (existing === undefined || existing.tenantId !== tenantId) return null;
    const updated: InstanceRecord = {
      ...existing,
      status: "disconnected",
      webhookTokenHash: null,
      webhookSecretHash: null,
      disconnectedAt: at,
      updatedAt: at,
    };
    this.rows.set(updated.id, updated);
    return copyRecord(updated);
  }

  async findActiveByWebhookTokenHash(
    tokenHash: string,
  ): Promise<InstanceRecord | null> {
    const found = [...this.rows.values()].find(
      (record) =>
        record.status === "active" && record.webhookTokenHash === tokenHash,
    );
    return found === undefined ? null : copyRecord(found);
  }
}

describe("shared legacy placeholder scope contract", () => {
  it("recognizes only the exact single workflows:read placeholder", () => {
    expect(isLegacyPlaceholderScopes(["workflows:read"])).toBe(true);
    expect(isLegacyPlaceholderScopes([" workflows:read "])).toBe(true);
    expect(isLegacyPlaceholderScopes(["Workflows:Read"])).toBe(true);
    expect(isLegacyPlaceholderScopes(["workflows:read", ""])).toBe(true);

    expect(isLegacyPlaceholderScopes([])).toBe(false);
    expect(isLegacyPlaceholderScopes([" ", ""])).toBe(false);
    expect(isLegacyPlaceholderScopes(["workflow:read"])).toBe(false);
    expect(
      isLegacyPlaceholderScopes(["workflows:read", "workflows:write"]),
    ).toBe(false);
    expect(
      isLegacyPlaceholderScopes(["workflows:read", "workflows:read"]),
    ).toBe(false);
  });

  it("normalizes placeholders to [] and copies real scope sets unchanged", () => {
    const legacy = ["workflows:read"];
    expect(normalizeInstanceScopes(legacy)).toEqual([]);
    expect(legacy).toEqual(["workflows:read"]);

    const single = ["workflow:read"];
    const normalizedSingle = normalizeInstanceScopes(single);
    expect(normalizedSingle).toEqual(["workflow:read"]);
    expect(normalizedSingle).not.toBe(single);

    const multi = ["workflows:read", "workflows:write"];
    const normalizedMulti = normalizeInstanceScopes(multi);
    expect(normalizedMulti).toEqual(["workflows:read", "workflows:write"]);
    expect(normalizedMulti).not.toBe(multi);
    expect(normalizeInstanceScopes([])).toEqual([]);
  });
});

describe("server boundary normalization", () => {
  it("normalizes legacy probe scopes from body and header results", async () => {
    const fromBody = await probeInstance({
      baseUrl: "http://127.0.0.1:5678",
      apiKey: "probe-key",
      fetchFn: (async () =>
        new Response(JSON.stringify({ data: [], scopes: ["workflows:read"] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as unknown as typeof fetch,
    });
    expect(fromBody.ok).toBe(true);
    expect(fromBody.scopes).toEqual([]);

    const fromHeader = await probeInstance({
      baseUrl: "http://127.0.0.1:5678",
      apiKey: "probe-key",
      fetchFn: (async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "x-n8n-scopes": "workflows:read" },
        })) as unknown as typeof fetch,
    });
    expect(fromHeader.ok).toBe(true);
    expect(fromHeader.scopes).toEqual([]);

    const multi = await probeInstance({
      baseUrl: "http://127.0.0.1:5678",
      apiKey: "probe-key",
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            data: [],
            scopes: ["workflows:read", "workflows:write"],
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
    });
    expect(multi.scopes).toEqual(["workflows:read", "workflows:write"]);
  });

  it("normalizes probe results before persistence and legacy rows on reads", async () => {
    const repository = new MemoryInstanceRepository();
    repository.rows.set(
      LEGACY_ID,
      makeRecord(LEGACY_ID, ["workflows:read"]),
    );
    repository.rows.set(SINGLE_ID, makeRecord(SINGLE_ID, ["workflow:read"]));
    repository.rows.set(
      MULTI_ID,
      makeRecord(MULTI_ID, ["workflows:read", "workflows:write"]),
    );

    const service = createInstanceService({
      repository,
      encryption,
      probe: async () => ({
        ok: true,
        deploymentType: "self_hosted",
        scopes: ["workflows:read"],
        httpStatus: 200,
      }),
      now: () => CREATED_AT,
      generateId: () => CREATED_ID,
      generateToken: () => "whk_scope_test",
      generateSecret: () => "whs_scope_test",
    });

    const created = await service.create({
      tenantId: TENANT_A,
      label: "Created legacy probe",
      baseUrl: "https://n8n.example.test",
      apiKey: "api-key",
    });
    expect(created.instance.scopes).toEqual([]);
    expect(repository.rows.get(CREATED_ID)?.scopes).toEqual([]);

    const listed = await service.list(TENANT_A);
    const listedById = new Map(listed.map((record) => [record.id, record]));
    expect(listedById.get(LEGACY_ID)?.scopes).toEqual([]);
    expect(listedById.get(SINGLE_ID)?.scopes).toEqual(["workflow:read"]);
    expect(listedById.get(MULTI_ID)?.scopes).toEqual([
      "workflows:read",
      "workflows:write",
    ]);

    expect((await service.get(TENANT_A, LEGACY_ID))?.scopes).toEqual([]);
    expect((await service.get(TENANT_A, SINGLE_ID))?.scopes).toEqual([
      "workflow:read",
    ]);

    const disconnected = await service.disconnect(TENANT_A, LEGACY_ID);
    expect(disconnected?.scopes).toEqual([]);

    const hookToken = "whk_scope_hook";
    const hookSecret = "whs_scope_hook";
    const hookId = "33333333-3333-4333-8333-333333333335";
    repository.rows.set(
      hookId,
      makeRecord(hookId, ["workflows:read"], {
        apiKeyEncrypted: null,
        webhookTokenHash: hashWebhookToken(hookToken),
        webhookSecretHash: hashWebhookSecret(hookSecret),
      }),
    );
    const hookHit = await service.authenticateHook({
      token: hookToken,
      secret: hookSecret,
    });
    expect(hookHit.status).toBe("ok");
    if (hookHit.status === "ok") {
      expect(hookHit.instance.scopes).toEqual([]);
    }
    const rotated = await service.rotateKey(TENANT_A, hookId, {
      apiKey: "rotated-key",
    });
    expect(rotated?.instance.scopes).toEqual([]);
  });

  it("serializes legacy record scopes as [] and preserves legitimate sets", () => {
    const legacy = serializeInstance(
      makeRecord(LEGACY_ID, ["workflows:read"]),
    );
    expect(legacy.scopes).toEqual([]);

    const single = serializeInstance(
      makeRecord(SINGLE_ID, ["workflow:read"]),
    );
    expect(single.scopes).toEqual(["workflow:read"]);

    const multi = serializeInstance(
      makeRecord(MULTI_ID, ["workflows:read", "workflows:write"]),
    );
    expect(multi.scopes).toEqual(["workflows:read", "workflows:write"]);
  });
});

describe("0021 migration contract", () => {
  const migrationSql = readFileSync(
    "apps/server/migrations/0021_instance_legacy_scope_cleanup.sql",
    "utf8",
  );

  it("repairs exact placeholder rows to [] without schema or timestamp changes", () => {
    expect(migrationSql).toMatch(
      /UPDATE\s+instances\s+SET\s+scopes\s*=\s*'\[\]'::jsonb\s+WHERE\s+scopes\s*=\s*'\["workflows:read"\]'::jsonb;/i,
    );
    expect(migrationSql).not.toMatch(/CREATE\s+(TABLE|INDEX)/i);
    expect(migrationSql).not.toMatch(/updated_at/i);
    expect(migrationSql).not.toMatch(/audit_events/i);
  });
});
