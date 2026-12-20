/**
 * View-model contracts for the audit log screen (issue #108). Values are
 * normalized from the issue #102 API payloads before they reach components.
 */

/** One normalized tenant audit event rendered in the audit table. */
export interface AuditEventItem {
  id: string;
  actor: string | null;
  action: string;
  target: string | null;
  /** `created_at` (or timestamp alias) exactly as returned by the API. */
  createdAt: string | null;
  hash: string | null;
  prevHash: string | null;
  beforeHash: string | null;
  afterHash: string | null;
}

/** Server-computed chain verification result (no browser hashing). */
export type AuditVerifyResult =
  | { valid: true; firstBrokenId: null }
  | { valid: false; firstBrokenId: string };

/** Verify-panel UI state machine. */
export type AuditVerifyState =
  | { status: "idle" }
  | { status: "verifying" }
  | { status: "valid" }
  | { status: "broken"; firstBrokenId: string }
  | { status: "error"; message: string };

export type AuditLoadErrorKind =
  | "network"
  | "unauthorized"
  | "forbidden"
  | "server"
  | "malformed";

export type FetchAuditEventsResult =
  | { ok: true; events: AuditEventItem[] }
  | { ok: false; error: AuditLoadErrorKind; message: string };

export type AuditVerifyErrorKind = AuditLoadErrorKind;

export type VerifyAuditChainResult =
  | { ok: true; result: AuditVerifyResult }
  | { ok: false; error: AuditVerifyErrorKind; message: string };
