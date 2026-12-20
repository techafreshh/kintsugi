/** Public audit domain barrel (issue #102). */
export { createAuditService, type AuditServiceOptions } from "./service.js";
export type {
  AppendAuditInput,
  AuditEventRecord,
  AuditRepository,
  AuditService,
  AuditVerifyResult,
} from "./types.js";
