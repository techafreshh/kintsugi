/**
 * Tolerant normalization of `GET /api/reports/weekly` payloads (issue #111).
 * Accepts snake_case fields and camelCase aliases, wrapped `report`/`weekly`
 * objects, numeric strings, and missing optional fields defaulting to 0/[].
 * Never calculates aggregates from raw failures.
 */
import {
  finiteNumber,
  firstRaw,
  firstString,
  isRecord,
  numberFrom,
  trimmedString,
  type UnknownRecord,
} from "@/features/failures/detail/parse-values";
import type {
  WeeklyBucket,
  WeeklyReportSummary,
  WeeklyTopWorkflow,
} from "./types.js";

function finiteNonNegative(value: unknown): number | null {
  const numeric = finiteNumber(value);
  return numeric === null ? null : Math.max(0, numeric);
}

function countFrom(record: UnknownRecord, keys: readonly string[]): number {
  const numeric = numberFrom([record], keys);
  return numeric === null ? 0 : Math.max(0, Math.round(numeric));
}

function rateFrom(
  record: UnknownRecord,
  fractionKeys: readonly string[],
  percentKeys: readonly string[],
): { fraction: number; percent: number } {
  const fraction = numberFrom([record], fractionKeys);
  const percent = numberFrom([record], percentKeys);
  if (fraction !== null) {
    const clamped = Math.max(0, fraction);
    return {
      fraction: clamped,
      percent:
        percent !== null
          ? Math.max(0, percent)
          : Math.round(clamped * 10_000) / 100,
    };
  }
  if (percent !== null) {
    const clamped = Math.max(0, percent);
    return {
      fraction: Math.round((clamped / 100) * 10_000) / 10_000,
      percent: clamped,
    };
  }
  return { fraction: 0, percent: 0 };
}

function parseTopWorkflow(value: unknown): WeeklyTopWorkflow | null {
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
    failures: countFrom(value, [
      "failures",
      "count",
      "failure_count",
      "failureCount",
    ]),
  };
}

function parseWeeklyBucket(value: unknown): WeeklyBucket | null {
  if (!isRecord(value)) return null;
  const week =
    firstString(value, ["week", "label", "iso_week", "isoWeek"]) ?? "";
  const weekStart =
    firstString(value, ["week_start", "weekStart", "start"]) ?? null;
  if (week === "" && weekStart === null) return null;
  const rate = rateFrom(
    value,
    ["fix_rate", "fixRate"],
    ["fix_rate_percent", "fixRatePercent"],
  );
  return {
    week,
    weekStart,
    failures: countFrom(value, [
      "failures",
      "total_failures",
      "totalFailures",
      "total",
    ]),
    fixed: countFrom(value, [
      "fixed_failures",
      "fixedFailures",
      "fixed",
      "resolved",
    ]),
    fixRate: rate.fraction,
    fixRatePercent: rate.percent,
    mttrMinutes:
      finiteNonNegative(numberFrom([value], ["mttr_minutes", "mttrMinutes"])) ??
      0,
  };
}

function arrayFrom(
  record: UnknownRecord,
  keys: readonly string[],
): unknown[] {
  const raw = firstRaw(record, keys);
  return Array.isArray(raw) ? raw : [];
}

/**
 * Normalizes a weekly report payload. Returns null only for unusable
 * non-object payloads; missing fields default to zeroes and empty lists.
 */
export function parseWeeklyReportPayload(
  value: unknown,
): WeeklyReportSummary | null {
  if (!isRecord(value)) return null;
  let source: UnknownRecord = value;
  if (isRecord(value.report)) source = value.report;
  else if (isRecord(value.weekly)) source = value.weekly;
  else if (isRecord(value.data)) source = value.data;

  const fixRate = rateFrom(
    source,
    ["fix_rate", "fixRate"],
    ["fix_rate_percent", "fixRatePercent"],
  );
  const replayAccuracy = rateFrom(
    source,
    ["replay_accuracy", "replayAccuracy"],
    ["replay_accuracy_percent", "replayAccuracyPercent"],
  );
  const mttrMs = finiteNonNegative(
    numberFrom([source], ["mttr_ms", "mttrMs"]),
  );

  const topWorkflows: WeeklyTopWorkflow[] = [];
  for (const entry of arrayFrom(source, [
    "top_workflows",
    "topWorkflows",
    "top_recurring_workflows",
    "topRecurringWorkflows",
    "workflows",
  ])) {
    const parsed = parseTopWorkflow(entry);
    if (parsed !== null) topWorkflows.push(parsed);
  }

  const weeks: WeeklyBucket[] = [];
  for (const entry of arrayFrom(source, [
    "weeks",
    "weekly_buckets",
    "weeklyBuckets",
  ])) {
    const parsed = parseWeeklyBucket(entry);
    if (parsed !== null) weeks.push(parsed);
  }

  return {
    week:
      firstString(source, [
        "week",
        "current_week",
        "currentWeek",
        "iso_week",
        "isoWeek",
      ]) ?? "",
    weekStart:
      firstString(source, ["week_start", "weekStart"]) ?? null,
    failures: countFrom(source, [
      "failures",
      "total_failures",
      "totalFailures",
      "total",
    ]),
    fixed: countFrom(source, [
      "fixed_failures",
      "fixedFailures",
      "fixed",
      "resolved",
    ]),
    fixRate: fixRate.fraction,
    fixRatePercent: fixRate.percent,
    mttrMinutes:
      finiteNonNegative(
        numberFrom([source], ["mttr_minutes", "mttrMinutes"]),
      ) ?? 0,
    mttrMs,
    replayAccuracy: replayAccuracy.fraction,
    replayAccuracyPercent: replayAccuracy.percent,
    replayPassed: countFrom(source, [
      "replay_passed",
      "replayPassed",
      "passed_replays",
      "passedReplays",
    ]),
    replayTotal: countFrom(source, [
      "replay_total",
      "replayTotal",
      "total_replays",
      "totalReplays",
    ]),
    topWorkflows,
    weeks,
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
