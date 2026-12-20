/**
 * Audit use cases (issue #102): tenant-scoped listing and hash-chain
 * verification over the injected repository port.
 */
import { verifyAuditChain } from "../security/audit-chain.js";
import type {
  AuditRepository,
  AuditService,
  AuditVerifyResult,
} from "./types.js";

export interface AuditServiceOptions {
  repository: AuditRepository;
}

export function createAuditService(options: AuditServiceOptions): AuditService {
  const { repository } = options;
  return {
    list(tenantId: string) {
      return repository.list(tenantId);
    },
    async verify(tenantId: string): Promise<AuditVerifyResult> {
      const events = await repository.listForVerify(tenantId);
      return verifyAuditChain(events);
    },
  };
}
