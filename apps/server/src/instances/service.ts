/**
 * Instance onboarding use cases (issue #89): tenant-scoped register/list/get,
 * API-key envelope encryption with AAD `tenant_id:instance_id`, health probe
 * recording, secret rotation, soft disconnect revocation, and hook auth.
 * Framework- and pg-free: persistence goes through `InstanceRepository`.
 */
import { randomUUID } from "node:crypto";
import { normalizeInstanceScopes } from "@kintsugi/shared";
import {
  decryptApiKey,
  encryptApiKey,
  generateWebhookSecret,
  generateWebhookToken,
  hashWebhookSecret,
  hashWebhookToken,
  verifyWebhookSecret,
  type EncryptionConfig,
} from "../security/crypto.js";
import {
  detectDeploymentType,
  probeInstance,
  type DeploymentType,
  type ProbeResult,
} from "./health.js";

export type { DeploymentType } from "./health.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for canonical hyphenated UUIDs; malformed path ids never reach SQL. */
export function isInstanceId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export interface InstanceRecord {
  id: string;
  tenantId: string;
  label: string;
  baseUrl: string;
  status: string;
  apiKeyEncrypted: string | null;
  encryptionKeyId: string | null;
  webhookTokenHash: string | null;
  webhookSecretHash: string | null;
  deploymentType: DeploymentType | null;
  scopes: string[];
  healthStatus: string | null;
  lastCheckedAt: Date | null;
  disconnectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RotateKeyRecord {
  tenantId: string;
  id: string;
  apiKeyEncrypted: string;
  encryptionKeyId: string;
  webhookSecretHash: string;
  updatedAt: Date;
}

export interface InstanceRepository {
  listByTenant(tenantId: string): Promise<InstanceRecord[]>;
  findById(tenantId: string, id: string): Promise<InstanceRecord | null>;
  create(input: InstanceRecord, actor?: string | null): Promise<InstanceRecord>;
  updateRotatedKey(
    input: RotateKeyRecord,
    actor?: string | null,
  ): Promise<InstanceRecord | null>;
  disconnect(
    tenantId: string,
    id: string,
    at: Date,
    actor?: string | null,
  ): Promise<InstanceRecord | null>;
  findActiveByWebhookTokenHash(tokenHash: string): Promise<InstanceRecord | null>;
}

export interface CreateInstanceInput {
  tenantId: string;
  label: string;
  baseUrl: string;
  apiKey: string;
}

export interface RotateKeyInput {
  apiKey?: string;
}

export interface CreateInstanceResult {
  instance: InstanceRecord;
  webhookToken: string;
  webhookSecret: string;
}

export interface RotateKeyResult {
  instance: InstanceRecord;
  webhookSecret: string;
}

export type HookAuthResult =
  | { status: "ok"; instance: InstanceRecord }
  | { status: "not_found" }
  | { status: "unauthorized" };

export interface InstanceService {
  create(
    input: CreateInstanceInput,
    actor?: string | null,
  ): Promise<CreateInstanceResult>;
  list(tenantId: string): Promise<InstanceRecord[]>;
  get(tenantId: string, id: string): Promise<InstanceRecord | null>;
  rotateKey(
    tenantId: string,
    id: string,
    input?: RotateKeyInput,
    actor?: string | null,
  ): Promise<RotateKeyResult | null>;
  disconnect(
    tenantId: string,
    id: string,
    actor?: string | null,
  ): Promise<InstanceRecord | null>;
  authenticateHook(input: {
    token: string;
    secret: string | null;
  }): Promise<HookAuthResult>;
}

export type InstanceProbe = (input: {
  baseUrl: string;
  apiKey: string;
}) => Promise<ProbeResult>;

export interface InstanceServiceOptions {
  repository: InstanceRepository;
  encryption: EncryptionConfig;
  probe?: InstanceProbe;
  now?: () => Date;
  generateId?: () => string;
  generateToken?: () => string;
  generateSecret?: () => string;
}

function normalizeScopes(record: InstanceRecord): InstanceRecord {
  return {
    ...record,
    scopes: normalizeInstanceScopes(record.scopes),
  };
}

function failedProbe(baseUrl: string): ProbeResult {
  return {
    ok: false,
    deploymentType: detectDeploymentType(baseUrl),
    scopes: [],
    httpStatus: null,
  };
}

export function createInstanceService(
  options: InstanceServiceOptions,
): InstanceService {
  const { repository, encryption } = options;
  const probe: InstanceProbe =
    options.probe ?? ((input) => probeInstance(input));
  const now = options.now ?? (() => new Date());
  const generateId = options.generateId ?? (() => randomUUID());
  const generateToken = options.generateToken ?? generateWebhookToken;
  const generateSecret = options.generateSecret ?? generateWebhookSecret;

  async function safeProbe(input: {
    baseUrl: string;
    apiKey: string;
  }): Promise<ProbeResult> {
    try {
      return await probe(input);
    } catch {
      return failedProbe(input.baseUrl);
    }
  }

  return {
    async create(
      input: CreateInstanceInput,
      actor?: string | null,
    ): Promise<CreateInstanceResult> {
      const id = generateId();
      const createdAt = now();
      const apiKeyEncrypted = encryptApiKey(input.apiKey, {
        config: encryption,
        tenantId: input.tenantId,
        instanceId: id,
      });
      const webhookToken = generateToken();
      const webhookSecret = generateSecret();
      const result = await safeProbe({
        baseUrl: input.baseUrl,
        apiKey: input.apiKey,
      });
      const checkedAt = now();
      const record: InstanceRecord = {
        id,
        tenantId: input.tenantId,
        label: input.label,
        baseUrl: input.baseUrl,
        status: "active",
        apiKeyEncrypted,
        encryptionKeyId: encryption.keyId,
        webhookTokenHash: hashWebhookToken(webhookToken),
        webhookSecretHash: hashWebhookSecret(webhookSecret),
        deploymentType: result.deploymentType,
        scopes: normalizeInstanceScopes(result.scopes),
        healthStatus: result.ok ? "healthy" : "unreachable",
        lastCheckedAt: checkedAt,
        disconnectedAt: null,
        createdAt,
        updatedAt: checkedAt,
      };
      const persisted = await repository.create(record, actor);
      return {
        instance: normalizeScopes(persisted),
        webhookToken,
        webhookSecret,
      };
    },

    async list(tenantId: string): Promise<InstanceRecord[]> {
      const records = await repository.listByTenant(tenantId);
      return records.map(normalizeScopes);
    },

    async get(tenantId: string, id: string): Promise<InstanceRecord | null> {
      if (!isInstanceId(id)) return null;
      const record = await repository.findById(tenantId, id);
      return record === null ? null : normalizeScopes(record);
    },

    async rotateKey(
      tenantId: string,
      id: string,
      input: RotateKeyInput = {},
      actor?: string | null,
    ): Promise<RotateKeyResult | null> {
      if (!isInstanceId(id)) return null;
      const existing = await repository.findById(tenantId, id);
      if (existing === null || existing.status !== "active") return null;

      let plaintext: string;
      const requestedKey = input.apiKey?.trim();
      if (requestedKey !== undefined && requestedKey !== "") {
        plaintext = requestedKey;
      } else {
        if (existing.apiKeyEncrypted === null) return null;
        plaintext = decryptApiKey(existing.apiKeyEncrypted, {
          config: encryption,
          tenantId,
          instanceId: existing.id,
        });
      }

      const apiKeyEncrypted = encryptApiKey(plaintext, {
        config: encryption,
        tenantId,
        instanceId: existing.id,
      });
      const webhookSecret = generateSecret();
      const updated = await repository.updateRotatedKey(
        {
          tenantId,
          id: existing.id,
          apiKeyEncrypted,
          encryptionKeyId: encryption.keyId,
          webhookSecretHash: hashWebhookSecret(webhookSecret),
          updatedAt: now(),
        },
        actor,
      );
      if (updated === null) return null;
      return { instance: normalizeScopes(updated), webhookSecret };
    },

    async disconnect(
      tenantId: string,
      id: string,
      actor?: string | null,
    ): Promise<InstanceRecord | null> {
      if (!isInstanceId(id)) return null;
      const record = await repository.disconnect(tenantId, id, now(), actor);
      return record === null ? null : normalizeScopes(record);
    },

    async authenticateHook(input: {
      token: string;
      secret: string | null;
    }): Promise<HookAuthResult> {
      if (typeof input.token !== "string" || input.token === "") {
        return { status: "not_found" };
      }
      const record = await repository.findActiveByWebhookTokenHash(
        hashWebhookToken(input.token),
      );
      if (record === null || record.status !== "active") {
        return { status: "not_found" };
      }
      const secret = input.secret;
      if (
        record.webhookSecretHash === null ||
        typeof secret !== "string" ||
        !verifyWebhookSecret(secret, record.webhookSecretHash)
      ) {
        return { status: "unauthorized" };
      }
      return { status: "ok", instance: normalizeScopes(record) };
    },
  };
}
