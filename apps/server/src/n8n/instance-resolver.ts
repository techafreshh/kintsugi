/**
 * Shared tenant-scoped instance n8n client resolver: loads the instance row
 * through the injected repository and decrypts its API key with one shared
 * encryption config so onboarding, approval, publish, and verification agree.
 */
import type { InstanceRepository } from "../instances/service.js";
import type { EncryptionConfig } from "../security/crypto.js";
import type { N8nClient, N8nClientConfig } from "./client.js";
import { createInstanceN8nClient } from "./credentials.js";

export interface InstanceClientResolverInput {
  tenantId: string;
  instanceId: string | null | undefined;
}

export type InstanceClientResolver = (
  input: InstanceClientResolverInput,
) => Promise<N8nClient | null>;

export interface InstanceClientResolverOptions {
  repository: InstanceRepository;
  encryption: EncryptionConfig;
  clientOptions?: Omit<N8nClientConfig, "baseUrl" | "apiKey">;
}

export function createInstanceClientResolver(
  options: InstanceClientResolverOptions,
): InstanceClientResolver {
  const { repository, encryption, clientOptions } = options;
  return async ({ tenantId, instanceId }) => {
    if (typeof instanceId !== "string" || instanceId.trim() === "") {
      return null;
    }
    const instance = await repository.findById(tenantId, instanceId);
    if (
      instance === null ||
      instance.apiKeyEncrypted === null ||
      instance.baseUrl.trim() === ""
    ) {
      return null;
    }
    return createInstanceN8nClient({
      instance: {
        id: instance.id,
        tenantId: instance.tenantId,
        baseUrl: instance.baseUrl,
        apiKeyEncrypted: instance.apiKeyEncrypted,
      },
      encryption,
      ...(clientOptions ?? {}),
    });
  };
}
