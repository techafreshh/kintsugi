/**
 * Hash-chained audit log primitives (issue #102): canonical sorted-key JSON,
 * target/state hash derivation, event hashing, and two-pass chain verification.
 * Pure module: no SQL, framework, or HTTP imports.
 */
import { createHash } from "node:crypto";

/** First event in every tenant chain chains from this all-zero digest. */
export const AUDIT_GENESIS_HASH = "0".repeat(64);

export interface AuditChainEvent {
  id: string;
  tenant_id: string;
  actor: string | null;
  action: string;
  target: string | null;
  payload: Record<string, unknown>;
  before_hash: string | null;
  after_hash: string | null;
  prev_hash: string | null;
  hash: string | null;
  created_at: string;
}

export type AuditVerifyResult =
  | { valid: true }
  | { valid: false; first_broken_id: string };

type UnknownRecord = Record<string, unknown>;

const TARGET_KEYS = [
  "target",
  "patch_id",
  "failure_id",
  "approval_id",
  "instance_id",
  "workflow_id",
  "execution_id",
  "replay_id",
  "diagnosis_id",
] as const;

/** Compact deterministic JSON with recursively sorted object keys. */
export function canonicalAuditJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : "null";
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "bigint") return JSON.stringify(String(value));
  if (Array.isArray(value)) {
    return `[${value
      .map((entry) => (entry === undefined ? "null" : canonicalAuditJson(entry)))
      .join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as UnknownRecord;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalAuditJson(record[key])}`)
      .join(",")}}`;
  }
  return "null";
}

function scalarTarget(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "bigint") return String(value);
  return null;
}

/** Picks the first non-empty scalar target identifier from an audit payload. */
export function deriveAuditTarget(
  payload: Record<string, unknown>,
): string | null {
  for (const key of TARGET_KEYS) {
    const target = scalarTarget(payload[key]);
    if (target !== null) return target;
  }
  return null;
}

function firstState(
  payload: Record<string, unknown>,
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    const value = payload[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

export interface AuditStateHashes {
  beforeHash: string | null;
  afterHash: string | null;
}

/** Hashes canonical `{action, target, state}` documents for before/after. */
export function deriveAuditStateHashes(
  payload: Record<string, unknown>,
  eventAction?: string,
): AuditStateHashes {
  const payloadAction =
    typeof payload.action === "string" && payload.action.trim() !== ""
      ? payload.action
      : null;
  const action = payloadAction ?? eventAction ?? "";
  const target = deriveAuditTarget(payload);
  const hashState = (state: unknown): string | null => {
    if (state === undefined) return null;
    return createHash("sha256")
      .update(canonicalAuditJson({ action, target, state }), "utf8")
      .digest("hex");
  };
  return {
    beforeHash: hashState(firstState(payload, ["before", "previous", "from"])),
    afterHash: hashState(firstState(payload, ["after", "next", "to"])),
  };
}

export type AuditEventHashInput = Omit<AuditChainEvent, "hash">;

/** SHA-256 hex over the canonical event fields plus `prev_hash`. */
export function computeAuditEventHash(event: AuditEventHashInput): string {
  const canonical = canonicalAuditJson({
    action: event.action,
    actor: event.actor,
    after_hash: event.after_hash,
    before_hash: event.before_hash,
    created_at: event.created_at,
    id: event.id,
    payload: event.payload,
    prev_hash: event.prev_hash,
    target: event.target,
    tenant_id: event.tenant_id,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function compareEvents(left: AuditChainEvent, right: AuditChainEvent): number {
  if (left.created_at !== right.created_at) {
    return left.created_at < right.created_at ? -1 : 1;
  }
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}

/**
 * Verifies a tenant chain in `(created_at, id)` order. Pass one checks each
 * row's self-hash (catching field edits); pass two checks `prev_hash` linkage
 * from genesis (catching deletions/reordering/link rewrites).
 */
export function verifyAuditChain(
  events: readonly AuditChainEvent[],
): AuditVerifyResult {
  const ordered = [...events].sort(compareEvents);
  for (const event of ordered) {
    if (typeof event.hash !== "string" || event.hash.length === 0) {
      return { valid: false, first_broken_id: event.id };
    }
    if (event.hash !== computeAuditEventHash(event)) {
      return { valid: false, first_broken_id: event.id };
    }
  }
  let expectedPrev = AUDIT_GENESIS_HASH;
  for (const event of ordered) {
    if (event.prev_hash !== expectedPrev) {
      return { valid: false, first_broken_id: event.id };
    }
    expectedPrev = event.hash as string;
  }
  return { valid: true };
}
