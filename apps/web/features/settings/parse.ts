/**
 * Tolerant normalization of `GET /api/settings` payloads (issue #351).
 * Accepts snake_case server fields and camelCase aliases, wrapped
 * `settings`/`data` objects, numeric strings, and missing optional fields
 * defaulting to the server limits. Returns null only for unusable roots.
 */
import {
  firstRaw,
  firstString,
  isRecord,
  numberFrom,
  parseBool,
  trimmedString,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import type {
  SettingsNotificationChannel,
  SettingsNotifications,
  WorkspaceSettings,
} from "./types.js";

export const DEFAULT_MAX_PAYLOAD_BYTES = 1_048_576;
export const DEFAULT_RATE_LIMIT = 60;
export const DEFAULT_RATE_WINDOW_MS = 60_000;
export const DEFAULT_RETENTION_DAYS = 30;
export const DEFAULT_POLL_INTERVAL_MS = 500;
export const DEFAULT_POLL_TIMEOUT_MS = 15_000;

function positiveFrom(
  record: UnknownRecord,
  keys: readonly string[],
  fallback: number,
): number {
  const numeric = numberFrom([record], keys);
  return numeric !== null && numeric > 0 ? numeric : fallback;
}

function nonNegativeFrom(
  record: UnknownRecord,
  keys: readonly string[],
  fallback: number,
): number {
  const numeric = numberFrom([record], keys);
  return numeric !== null && numeric >= 0 ? numeric : fallback;
}

function nestedRecord(
  source: UnknownRecord,
  keys: readonly string[],
): UnknownRecord {
  const raw = firstRaw(source, keys);
  return isRecord(raw) ? raw : source;
}

function parseChannel(value: unknown): SettingsNotificationChannel | null {
  if (typeof value === "string") {
    const name = trimmedString(value);
    return name === null ? null : { name, enabled: true };
  }
  if (!isRecord(value)) return null;
  const name = firstString(value, [
    "name",
    "label",
    "id",
    "channel",
    "type",
  ]);
  if (name === null) return null;
  const enabled = parseBool(firstRaw(value, ["enabled", "active", "on"]));
  return { name, enabled: enabled ?? true };
}

function parseChannels(value: unknown): SettingsNotificationChannel[] {
  if (!Array.isArray(value)) return [];
  const channels: SettingsNotificationChannel[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const parsed = parseChannel(entry);
    if (parsed === null || seen.has(parsed.name)) continue;
    seen.add(parsed.name);
    channels.push(parsed);
  }
  return channels;
}

function parseNotifications(source: UnknownRecord): SettingsNotifications {
  const notifications = nestedRecord(source, ["notifications", "outbound"]);
  const enabledRaw = firstRaw(notifications, [
    "audit_log_enabled",
    "auditLogEnabled",
    "audit_enabled",
    "auditEnabled",
  ]);
  const auditLogEnabled = parseBool(enabledRaw) ?? true;
  const channelsRaw = firstRaw(notifications, [
    "channels",
    "outbound_channels",
    "outboundChannels",
  ]);
  return {
    auditLogEnabled,
    channels: parseChannels(channelsRaw),
  };
}

/**
 * Normalizes a workspace settings payload. Returns null only for non-object
 * roots; missing fields fall back to the server defaults and empty channels.
 */
export function parseSettingsPayload(value: unknown): WorkspaceSettings | null {
  if (!isRecord(value)) return null;
  let source: UnknownRecord = value;
  if (isRecord(value.settings)) source = value.settings;
  else if (isRecord(value.data)) source = value.data;

  const workspace = nestedRecord(source, ["workspace"]);
  const capture = nestedRecord(source, ["capture", "hook_capture", "hookCapture"]);
  const artifacts = nestedRecord(source, ["artifacts", "artifact"]);
  const publish = nestedRecord(source, ["publish"]);

  return {
    workspace: {
      tenantId:
        firstString(workspace, [
          "tenant_id",
          "tenantId",
          "tenant",
          "workspace_id",
          "workspaceId",
        ]) ?? "",
      userId:
        firstString(workspace, ["user_id", "userId", "user"]) ?? "",
      role:
        firstString(workspace, ["role", "user_role", "userRole"]) ?? "unknown",
    },
    capture: {
      maxPayloadBytes: positiveFrom(
        capture,
        [
          "max_payload_bytes",
          "maxPayloadBytes",
          "max_hook_payload_bytes",
          "maxHookPayloadBytes",
        ],
        DEFAULT_MAX_PAYLOAD_BYTES,
      ),
      rateLimit: positiveFrom(
        capture,
        ["rate_limit", "rateLimit", "hook_rate_limit", "hookRateLimit"],
        DEFAULT_RATE_LIMIT,
      ),
      rateWindowMs: positiveFrom(
        capture,
        [
          "rate_window_ms",
          "rateWindowMs",
          "hook_rate_window_ms",
          "hookRateWindowMs",
        ],
        DEFAULT_RATE_WINDOW_MS,
      ),
    },
    artifacts: {
      retentionDays: nonNegativeFrom(
        artifacts,
        [
          "retention_days",
          "retentionDays",
          "artifact_retention_days",
          "artifactRetentionDays",
        ],
        DEFAULT_RETENTION_DAYS,
      ),
    },
    publish: {
      pollIntervalMs: positiveFrom(
        publish,
        [
          "poll_interval_ms",
          "pollIntervalMs",
          "publish_poll_interval_ms",
          "publishPollIntervalMs",
        ],
        DEFAULT_POLL_INTERVAL_MS,
      ),
      pollTimeoutMs: positiveFrom(
        publish,
        [
          "poll_timeout_ms",
          "pollTimeoutMs",
          "publish_poll_timeout_ms",
          "publishPollTimeoutMs",
        ],
        DEFAULT_POLL_TIMEOUT_MS,
      ),
    },
    notifications: parseNotifications(source),
  };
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
