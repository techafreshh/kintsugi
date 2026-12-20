/**
 * Audit domain contracts (issue #102): stored chain event shape, append input,
 * repository port, and service interface. No SQL, HTTP, or framework imports.
 */
import type {
  AuditChainEvent,
  AuditVerifyResult,
} from "../security/audit-chain.js";

export type AuditEventRecord = AuditChainEvent;
export type { AuditVerifyResult };

export interface AppendAuditInput {
  tenantId: string;
  actor: string | null;
  action: string;
  payload: Record<string, unknown>;
  target?: string | null;
  beforeHash?: string | null;
  afterHash?: string | null;
}

export interface AuditRepository {
  /** Tenant events newest-first for `GET /api/audit`. */
  list(tenantId: string): Promise<AuditEventRecord[]>;
  /** Tenant events oldest-first for chain verification. */
  listForVerify(tenantId: string): Promise<AuditEventRecord[]>;
}

export interface AuditService {
  list(tenantId: string): Promise<AuditEventRecord[]>;
  verify(tenantId: string): Promise<AuditVerifyResult>;
}
