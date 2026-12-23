/**
 * Tolerant normalization of instance, one-time credential, test-failure, and
 * failure-list payloads (issue #107). Never throws; malformed entries and
 * missing fields degrade safely instead of leaking into components.
 */
import { normalizeInstanceScopes } from "@kintsugi/shared";
import type {
  InstanceItem,
  LastEventEntry,
  OneTimeCredentials,
} from "./types.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function firstString(
  record: UnknownRecord,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = trimmedString(record[key]);
    if (value !== null) return value;
  }
  return null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const text = trimmedString(entry);
    if (text !== null && !out.includes(text)) out.push(text);
  }
  return out;
}

/** Parses one serialized instance; null when an id cannot be found. */
export function parseInstanceItem(value: unknown): InstanceItem | null {
  if (!isRecord(value)) return null;
  const id = firstString(value, ["id", "instance_id", "instanceId"]);
  if (id === null) return null;
  return {
    id,
    label:
      firstString(value, ["label", "name"]) ?? "",
    baseUrl:
      firstString(value, ["base_url", "baseUrl", "baseURL", "url"]) ?? "",
    status: firstString(value, ["status"]) ?? "unknown",
    deploymentType: firstString(value, [
      "deployment_type",
      "deploymentType",
    ]),
    scopes: normalizeInstanceScopes(stringArray(value.scopes)),
    healthStatus: firstString(value, ["health_status", "healthStatus"]),
    lastCheckedAt: firstString(value, ["last_checked_at", "lastCheckedAt"]),
    createdAt: firstString(value, ["created_at", "createdAt"]),
    updatedAt: firstString(value, ["updated_at", "updatedAt"]),
  };
}

function parseItemList(value: unknown[]): InstanceItem[] {
  const items: InstanceItem[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const parsed = parseInstanceItem(entry);
    if (parsed === null || seen.has(parsed.id)) continue;
    seen.add(parsed.id);
    items.push(parsed);
  }
  return items;
}

/** Parses `GET /api/instances`; accepts `{instances:[...]}` or a bare array. */
export function parseInstancesPayload(value: unknown): InstanceItem[] | null {
  if (Array.isArray(value)) return parseItemList(value);
  if (!isRecord(value)) return null;
  if (Array.isArray(value.instances)) return parseItemList(value.instances);
  return null;
}

/** Parses the create response into the row item plus one-time credentials. */
export function parseCreatePayload(value: unknown): {
  item: InstanceItem;
  credentials: OneTimeCredentials;
} | null {
  const item = parseInstanceItem(value);
  if (item === null || !isRecord(value)) return null;
  const hookUrl = firstString(value, ["hook_url", "hookUrl"]);
  const webhookSecret = firstString(value, ["webhook_secret", "webhookSecret"]);
  if (hookUrl === null || webhookSecret === null) return null;
  return {
    item,
    credentials: {
      instanceId: item.id,
      label: item.label,
      hookUrl,
      webhookToken: firstString(value, ["webhook_token", "webhookToken"]),
      webhookSecret,
    },
  };
}

/** Parses the rotate response; requires the new one-time webhook secret. */
export function parseRotatePayload(value: unknown): {
  item: InstanceItem;
  webhookSecret: string;
} | null {
  const item = parseInstanceItem(value);
  if (item === null || !isRecord(value)) return null;
  const webhookSecret = firstString(value, ["webhook_secret", "webhookSecret"]);
  if (webhookSecret === null) return null;
  return { item, webhookSecret };
}

/** Parses the disconnect response `{ok, id, status}`. */
export function parseDisconnectPayload(value: unknown): {
  id: string;
  status: string;
} | null {
  if (!isRecord(value)) return null;
  const id = firstString(value, ["id", "instance_id", "instanceId"]);
  const status = firstString(value, ["status"]);
  if (id === null || status === null) return null;
  return { id, status };
}

/** Parses the test-failure response `{ok, failure_id, created}`. */
export function parseTestFailurePayload(value: unknown): {
  failureId: string;
  created: boolean;
} | null {
  if (!isRecord(value)) return null;
  const failureId = firstString(value, [
    "failure_id",
    "failureId",
    "id",
  ]);
  if (failureId === null) return null;
  return {
    failureId,
    created: typeof value.created === "boolean" ? value.created : true,
  };
}

/** Parses failure list rows into instance last-event entries. */
export function parseLastEventEntries(value: unknown): LastEventEntry[] | null {
  if (!isRecord(value) || !Array.isArray(value.failures)) return null;
  const entries: LastEventEntry[] = [];
  for (const row of value.failures) {
    if (!isRecord(row)) continue;
    const failureId = firstString(row, ["id", "failure_id", "failureId"]);
    const instanceId = firstString(row, [
      "instance_id",
      "instanceId",
      "instance",
    ]);
    if (failureId === null || instanceId === null) continue;
    entries.push({
      failureId,
      instanceId,
      status: firstString(row, ["status"]) ?? "unknown",
      createdAt: firstString(row, ["created_at", "createdAt"]),
    });
  }
  return entries;
}

/** Extracts a non-empty API `message` or `error` token for error display. */
export function apiMessageFrom(value: unknown): string | null {
  if (!isRecord(value)) return null;
  return firstString(value, ["message", "error"]);
}
