/**
 * Pure filter parsing, URL serialization, and row matching for the failures
 * list. Date bounds are inclusive UTC calendar days matching the server's
 * `YYYY-MM-DD` normalization.
 */
import { normalizeFailureStatusKey } from "@/features/failures/list/status";
import type {
  FailureFilters,
  FailureInstanceOption,
  FailureListItem,
} from "./types.js";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export const EMPTY_FAILURE_FILTERS: Readonly<FailureFilters> = Object.freeze({
  status: "",
  instanceId: "",
  workflowId: "",
  from: "",
  to: "",
});

function firstParam(
  searchParams: URLSearchParams,
  keys: readonly string[],
): string {
  for (const key of keys) {
    const value = searchParams.get(key);
    if (value !== null && value.trim() !== "") return value.trim();
  }
  return "";
}

function parseDateOnly(value: string): Date | null {
  const trimmed = value.trim();
  if (!DATE_ONLY_PATTERN.test(trimmed)) return null;
  const date = new Date(`${trimmed}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) return null;
  if (date.toISOString().slice(0, 10) !== trimmed) return null;
  return date;
}

/** Parses URL query params into normalized filters; invalid values are ignored. */
export function parseFailureFilters(searchParams: URLSearchParams): FailureFilters {
  const statusRaw = firstParam(searchParams, ["status"]);
  const status = statusRaw === "" ? "" : normalizeFailureStatusKey(statusRaw);

  const instanceId = firstParam(searchParams, ["instance", "instance_id"]);
  const workflowId = firstParam(searchParams, ["workflow", "workflow_id"]);

  const fromRaw = firstParam(searchParams, ["from"]);
  const from = parseDateOnly(fromRaw) === null ? "" : fromRaw;
  const toRaw = firstParam(searchParams, ["to"]);
  const to = parseDateOnly(toRaw) === null ? "" : toRaw;

  return { status, instanceId, workflowId, from, to };
}

/** Serializes only active filters into canonical query params. */
export function buildFailureSearchParams(filters: FailureFilters): URLSearchParams {
  const params = new URLSearchParams();
  const status = normalizeFailureStatusKey(filters.status);
  if (status !== "") params.set("status", status);
  const instanceId = filters.instanceId.trim();
  if (instanceId !== "") params.set("instance", instanceId);
  const workflowId = filters.workflowId.trim();
  if (workflowId !== "") params.set("workflow", workflowId);
  const from = filters.from.trim();
  if (parseDateOnly(from) !== null) params.set("from", from);
  const to = filters.to.trim();
  if (parseDateOnly(to) !== null) params.set("to", to);
  return params;
}

export function hasActiveFailureFilters(filters: FailureFilters): boolean {
  const status = normalizeFailureStatusKey(filters.status);
  const from = filters.from.trim();
  const to = filters.to.trim();
  return (
    status !== "" ||
    filters.instanceId.trim() !== "" ||
    filters.workflowId.trim() !== "" ||
    parseDateOnly(from) !== null ||
    parseDateOnly(to) !== null
  );
}

/** Unique labeled instance options from loaded rows, sorted by label then id. */
export function collectInstanceOptions(
  rows: readonly Pick<FailureListItem, "instanceId" | "instanceLabel">[],
): FailureInstanceOption[] {
  const labels = new Map<string, string>();
  for (const row of rows) {
    const id = row.instanceId?.trim() ?? "";
    if (id === "") continue;
    const label = row.instanceLabel?.trim() ?? "";
    const existing = labels.get(id);
    if (existing === undefined) {
      labels.set(id, label !== "" ? label : id);
    } else if (existing === id && label !== "") {
      labels.set(id, label);
    }
  }
  return [...labels.entries()]
    .map(([id, label]) => ({ id, label }))
    .sort((left, right) => {
      const byLabel = left.label.localeCompare(right.label);
      return byLabel !== 0 ? byLabel : left.id.localeCompare(right.id);
    });
}

/** Applies status, instance, workflow, and inclusive UTC date filters. */
export function filterFailures(
  rows: readonly FailureListItem[],
  filters: FailureFilters,
): FailureListItem[] {
  const status = normalizeFailureStatusKey(filters.status);
  const instanceId = filters.instanceId.trim();
  const workflowId = filters.workflowId.trim().toLowerCase();
  const from = parseDateOnly(filters.from);
  const to = parseDateOnly(filters.to);
  const fromMs = from === null ? null : from.getTime();
  const toMs = to === null ? null : to.getTime() + DAY_MS - 1;

  return rows.filter((row) => {
    if (status !== "" && normalizeFailureStatusKey(row.status) !== status) return false;
    if (instanceId !== "" && (row.instanceId?.trim() ?? "") !== instanceId) {
      return false;
    }
    if (
      workflowId !== "" &&
      (row.workflowId?.trim().toLowerCase() ?? "") !== workflowId
    ) {
      return false;
    }
    if (fromMs !== null || toMs !== null) {
      const createdAt = row.createdAt === null ? Number.NaN : Date.parse(row.createdAt);
      if (!Number.isFinite(createdAt)) return false;
      if (fromMs !== null && createdAt < fromMs) return false;
      if (toMs !== null && createdAt > toMs) return false;
    }
    return true;
  });
}
