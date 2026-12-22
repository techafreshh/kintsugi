/**
 * Tolerant normalization of `GET /api/overview` payloads (issue #412).
 * Accepts snake_case fields and camelCase aliases, wrapped `overview`/`data`
 * roots, numeric strings, and missing fields defaulting to 0/[]/null. Drops
 * malformed array entries and never computes aggregates from raw failures.
 */
import {
  apiMessageFrom,
  errorMessageFrom,
  firstRaw,
  firstString,
  isRecord,
  numberFrom,
  trimmedString,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import type {
  OverviewCounters,
  OverviewData,
  OverviewFailureItem,
  OverviewInstance,
  OverviewTopWorkflow,
} from "./types.js";

export { apiMessageFrom };

function countFrom(
  records: readonly UnknownRecord[],
  keys: readonly string[],
): number {
  const numeric = numberFrom(records, keys);
  return numeric === null ? 0 : Math.max(0, Math.round(numeric));
}

function optionalNonNegativeNumber(
  records: readonly UnknownRecord[],
  keys: readonly string[],
): number | null {
  const numeric = numberFrom(records, keys);
  return numeric === null ? null : Math.max(0, numeric);
}

function arrayFrom(record: UnknownRecord, keys: readonly string[]): unknown[] {
  const raw = firstRaw(record, keys);
  return Array.isArray(raw) ? raw : [];
}

function parseCounters(source: UnknownRecord): OverviewCounters {
  const nested = isRecord(source.counters) ? source.counters : null;
  const records = nested === null ? [source] : [nested, source];
  const mttrMs = optionalNonNegativeNumber(records, ["mttr_ms", "mttrMs"]);
  const minutes = optionalNonNegativeNumber(records, [
    "mttr_minutes",
    "mttrMinutes",
  ]);
  return {
    failures24h: countFrom(records, ["failures_24h", "failures24h"]),
    failures7d: countFrom(records, ["failures_7d", "failures7d"]),
    fixReady: countFrom(records, ["fix_ready", "fixReady"]),
    replayPassed: countFrom(records, ["replay_passed", "replayPassed"]),
    replayTotal: countFrom(records, ["replay_total", "replayTotal"]),
    verified: countFrom(records, ["verified"]),
    mttrMinutes:
      minutes ??
      (mttrMs === null ? 0 : Math.round((mttrMs / 60_000) * 100) / 100),
    mttrMs,
  };
}

function parseTopWorkflow(value: unknown): OverviewTopWorkflow | null {
  if (typeof value === "string") {
    const text = trimmedString(value);
    if (text === null) return null;
    return { workflowId: text, name: text, failures: 0 };
  }
  if (!isRecord(value)) return null;
  const workflowId = firstString(value, [
    "workflow_id",
    "workflowId",
    "id",
    "workflow",
  ]);
  const name =
    firstString(value, ["name", "workflow_name", "workflowName", "label"]) ??
    workflowId;
  if (workflowId === null && name === null) return null;
  const resolvedId = workflowId ?? name ?? "";
  return {
    workflowId: resolvedId,
    name: name ?? resolvedId,
    failures: countFrom([value], [
      "failures",
      "count",
      "failure_count",
      "failureCount",
    ]),
  };
}

function parseFailureItem(value: unknown): OverviewFailureItem | null {
  if (!isRecord(value)) return null;
  const id = firstString(value, ["id", "failure_id", "failureId"]);
  if (id === null) return null;
  const createdAt = firstString(value, ["created_at", "createdAt"]);
  const updatedAt = firstString(value, ["updated_at", "updatedAt"]);
  return {
    id,
    instanceId: firstString(value, ["instance_id", "instanceId"]),
    workflowId: firstString(value, ["workflow_id", "workflowId"]),
    workflowName: firstString(value, ["workflow_name", "workflowName"]),
    status: firstString(value, ["status"]) ?? "unknown",
    errorMessage: errorMessageFrom(value),
    createdAt,
    updatedAt: updatedAt ?? createdAt,
  };
}

function parseInstance(value: unknown): OverviewInstance | null {
  if (typeof value === "string") {
    const text = trimmedString(value);
    if (text === null) return null;
    return { id: text, label: text, status: "unknown", healthStatus: null };
  }
  if (!isRecord(value)) return null;
  const id = firstString(value, ["id", "instance_id", "instanceId"]);
  if (id === null) return null;
  const label =
    firstString(value, [
      "label",
      "name",
      "instance_name",
      "instanceName",
    ]) ?? id;
  return {
    id,
    label,
    status: firstString(value, ["status"]) ?? "unknown",
    healthStatus: firstString(value, ["health_status", "healthStatus"]),
  };
}

function parseList<T>(
  source: UnknownRecord,
  keys: readonly string[],
  parse: (value: unknown) => T | null,
): T[] {
  const result: T[] = [];
  for (const entry of arrayFrom(source, keys)) {
    const parsed = parse(entry);
    if (parsed !== null) result.push(parsed);
  }
  return result;
}

/**
 * Normalizes an overview payload. Returns null only for unusable non-object
 * payloads; missing fields default to zeroes and empty lists.
 */
export function parseOverviewPayload(value: unknown): OverviewData | null {
  if (!isRecord(value)) return null;
  let source: UnknownRecord = value;
  if (isRecord(value.overview)) source = value.overview;
  else if (isRecord(value.data)) source = value.data;

  return {
    generatedAt: firstString(source, ["generated_at", "generatedAt"]),
    instanceId: firstString(source, ["instance_id", "instanceId"]),
    counters: parseCounters(source),
    topWorkflows: parseList(
      source,
      [
        "top_workflows",
        "topWorkflows",
        "top_failing_workflows",
        "topFailingWorkflows",
        "workflows",
      ],
      parseTopWorkflow,
    ),
    recent: parseList(
      source,
      ["recent", "recent_feed", "recentFeed", "activity"],
      parseFailureItem,
    ),
    inbox: parseList(
      source,
      ["inbox", "failure_inbox", "failureInbox"],
      parseFailureItem,
    ),
    instances: parseList(source, ["instances"], parseInstance),
  };
}
