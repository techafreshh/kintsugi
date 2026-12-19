/**
 * Binds a stored, AES-256-GCM encrypted instance API key to an N8nClient.
 * Decryption happens in memory with the tenant/instance AAD and the plaintext
 * is passed straight into the client's private field — never logged, returned,
 * or accepted as a caller override.
 */
import {
  decryptApiKey,
  type EncryptionConfig,
} from "../security/crypto.js";
import { N8nClient, type N8nClientConfig } from "./client.js";

export interface StoredInstanceN8nCredentials {
  id: string;
  tenantId: string;
  baseUrl: string;
  apiKeyEncrypted: string | null;
}

type InstanceClientTransportOptions = Omit<N8nClientConfig, "baseUrl" | "apiKey">;

type EncryptionOption =
  | { encryption: EncryptionConfig }
  | { encryptionConfig: EncryptionConfig }
  | { config: EncryptionConfig };

export type CreateInstanceN8nClientOptions =
  | (InstanceClientTransportOptions &
      EncryptionOption &
      ({ tenantId: string; instanceId: string; baseUrl: string; apiKeyEncrypted: string } |
        { tenantId: string; instanceId: string; baseUrl: string; encryptedApiKey: string }))
  | (InstanceClientTransportOptions &
      EncryptionOption & { instance: StoredInstanceN8nCredentials });

const TRANSPORT_KEYS = [
  "timeoutMs",
  "maxRetries",
  "retryBaseDelayMs",
  "retryMaxDelayMs",
  "idempotencyHeader",
  "idempotencyKey",
  "fetchFn",
  "sleep",
  "now",
] as const;

function isEncryptionConfig(value: unknown): value is EncryptionConfig {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    Buffer.isBuffer(record.key) &&
    record.key.length === 32 &&
    typeof record.keyId === "string" &&
    record.keyId !== ""
  );
}

function requiredString(
  record: Record<string, unknown>,
  key: string,
): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`createInstanceN8nClient requires ${key}`);
  }
  return value;
}

function resolveCredentials(record: Record<string, unknown>): {
  tenantId: string;
  instanceId: string;
  baseUrl: string;
  apiKeyEncrypted: string;
} {
  const instanceValue = record.instance;
  if (
    typeof instanceValue === "object" &&
    instanceValue !== null &&
    !Array.isArray(instanceValue)
  ) {
    const instance = instanceValue as Record<string, unknown>;
    const tenantId =
      typeof instance.tenantId === "string" && instance.tenantId.trim() !== ""
        ? instance.tenantId
        : requiredString(record, "tenantId");
    const instanceId =
      typeof instance.id === "string" && instance.id.trim() !== ""
        ? instance.id
        : requiredString(record, "instanceId");
    const baseUrl =
      typeof instance.baseUrl === "string" && instance.baseUrl.trim() !== ""
        ? instance.baseUrl
        : requiredString(record, "baseUrl");
    const apiKeyEncrypted =
      typeof instance.apiKeyEncrypted === "string" &&
      instance.apiKeyEncrypted.trim() !== ""
        ? instance.apiKeyEncrypted
        : requiredString(instance, "apiKeyEncrypted");
    return { tenantId, instanceId, baseUrl, apiKeyEncrypted };
  }
  const apiKeyEncrypted =
    typeof record.apiKeyEncrypted === "string" &&
    record.apiKeyEncrypted.trim() !== ""
      ? record.apiKeyEncrypted
      : typeof record.encryptedApiKey === "string" &&
          record.encryptedApiKey.trim() !== ""
        ? record.encryptedApiKey
        : requiredString(record, "apiKeyEncrypted");
  return {
    tenantId: requiredString(record, "tenantId"),
    instanceId: requiredString(record, "instanceId"),
    baseUrl: requiredString(record, "baseUrl"),
    apiKeyEncrypted,
  };
}

/**
 * Decrypts an instance's stored API-key envelope and constructs an N8nClient.
 * Caller-supplied `apiKey` overrides are ignored; wrong-context envelopes
 * reject with the generic decryption error from `security/crypto`.
 */
export function createInstanceN8nClient(
  options: CreateInstanceN8nClientOptions,
): N8nClient {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("createInstanceN8nClient requires options");
  }
  const record = options as Record<string, unknown>;
  const encryptionCandidate =
    record.encryption ?? record.encryptionConfig ?? record.config;
  if (!isEncryptionConfig(encryptionCandidate)) {
    throw new TypeError("createInstanceN8nClient requires encryption config");
  }
  const { tenantId, instanceId, baseUrl, apiKeyEncrypted } =
    resolveCredentials(record);
  const apiKey = decryptApiKey(apiKeyEncrypted, {
    config: encryptionCandidate,
    tenantId,
    instanceId,
  });
  const clientConfig: Record<string, unknown> = { baseUrl, apiKey };
  for (const key of TRANSPORT_KEYS) {
    if (record[key] !== undefined) clientConfig[key] = record[key];
  }
  return new N8nClient(clientConfig as unknown as N8nClientConfig);
}
