/**
 * Tolerant normalization of audit list and verify payloads (issue #108).
 * Accepts snake_case server fields and camelCase aliases, never throws, and
 * never computes chain hashes: verification results come only from the server.
 */
import {
  firstString,
  isRecord,
  parseBool,
  trimmedString,
} from "@/features/failures/detail/parse-values";
import type { AuditEventItem, AuditVerifyResult } from "./types.js";

function parseAuditEvent(value: unknown): AuditEventItem | null {
  if (!isRecord(value)) return null;
  const id = firstString(value, ["id", "event_id", "eventId"]);
  if (id === null) return null;
  return {
    id,
    actor: firstString(value, ["actor", "user", "user_id", "userId"]),
    action: firstString(value, ["action", "event", "type"]) ?? "unknown",
    target: firstString(value, ["target", "target_id", "targetId"]),
    createdAt: firstString(value, [
      "created_at",
      "createdAt",
      "timestamp",
      "time",
    ]),
    hash: firstString(value, ["hash", "event_hash", "eventHash"]),
    prevHash: firstString(value, ["prev_hash", "prevHash"]),
    beforeHash: firstString(value, ["before_hash", "beforeHash"]),
    afterHash: firstString(value, ["after_hash", "afterHash"]),
  };
}

function timestampMs(value: string | null): number | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Sorts newest-first using parseable timestamps; invalid or missing
 * timestamps sort after valid ones while preserving original relative order.
 */
function sortNewestFirst(events: readonly AuditEventItem[]): AuditEventItem[] {
  return events
    .map((event, index) => ({
      event,
      index,
      ms: timestampMs(event.createdAt),
    }))
    .sort((left, right) => {
      if (left.ms !== null && right.ms !== null) {
        return right.ms - left.ms || left.index - right.index;
      }
      if (left.ms !== null) return -1;
      if (right.ms !== null) return 1;
      return left.index - right.index;
    })
    .map((entry) => entry.event);
}

/**
 * Normalizes `GET /api/audit` payloads: `{events}`, `{audit_events}`, or a
 * bare array. Returns null when the payload shape is unusable.
 */
export function parseAuditEventsPayload(
  value: unknown,
): AuditEventItem[] | null {
  let rawEntries: unknown;
  if (Array.isArray(value)) {
    rawEntries = value;
  } else if (isRecord(value)) {
    if (Array.isArray(value.events)) rawEntries = value.events;
    else if (Array.isArray(value.audit_events)) rawEntries = value.audit_events;
    else return null;
  } else {
    return null;
  }
  const events: AuditEventItem[] = [];
  for (const entry of rawEntries as unknown[]) {
    const parsed = parseAuditEvent(entry);
    if (parsed !== null) events.push(parsed);
  }
  return sortNewestFirst(events);
}

/**
 * Normalizes `GET /api/audit/verify`: `{valid:true}` or
 * `{valid:false, first_broken_id}`. A missing id degrades to `unknown`
 * instead of crashing; absent/non-boolean `valid` is malformed (null).
 */
export function parseAuditVerifyPayload(
  value: unknown,
): AuditVerifyResult | null {
  if (!isRecord(value)) return null;
  const valid = parseBool(value.valid);
  if (valid === null) return null;
  if (valid) return { valid: true, firstBrokenId: null };
  const firstBrokenId =
    firstString(value, [
      "first_broken_id",
      "firstBrokenId",
      "broken_id",
      "brokenId",
    ]) ?? "unknown";
  return { valid: false, firstBrokenId };
}

/** Extracts a plain-language API message from an error body, if present. */
export function apiMessageFrom(value: unknown): string | null {
  if (!isRecord(value)) return null;
  for (const key of ["message", "error", "reason"]) {
    const raw = value[key];
    const text = trimmedString(raw);
    if (text !== null) return text;
    if (isRecord(raw)) {
      const nested = firstString(raw, ["message", "error", "reason"]);
      if (nested !== null) return nested;
    }
  }
  return null;
}
