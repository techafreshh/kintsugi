/**
 * Pure weekly report aggregation (issue #111): failures, fix rate, MTTR,
 * top recurring workflows, replay accuracy, and ISO-week buckets. Tenant
 * scoping happens in persistence; these rules only shape loaded rows.
 */
import { normalizeStatus } from "../failures/state-machine.js";
import { normalizeReplayOutcome } from "../replay/report.js";
import type {
  ReportFailureRow,
  ReportReplayRow,
  WeeklyReport,
  WeeklyReportBucket,
  WeeklyTopWorkflow,
} from "./types.js";
import {
  currentWeek,
  isoWeekFor,
  parseTimestampMs,
  type IsoWeekInfo,
} from "./weeks.js";

/** Canonical failure statuses that count a failure as fixed. */
export const FIXED_STATUSES = ["verified", "published", "promoted"] as const;

const FIXED_STATUS_SET = new Set<string>(FIXED_STATUSES);

export const TOP_WORKFLOW_LIMIT = 5;

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function roundRate(value: number): number {
  return Number.isFinite(value) ? roundTo(value, 4) : 0;
}

export function roundMinutes(value: number): number {
  return Number.isFinite(value) ? roundTo(value, 2) : 0;
}

/** True when a failure status matches a canonical fixed status. */
export function isFixedStatus(status: string): boolean {
  const normalized =
    normalizeStatus(status) ??
    status.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return FIXED_STATUS_SET.has(normalized);
}

function effectiveMttrMs(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function averageMttr(values: readonly (number | null)[]): {
  minutes: number;
  ms: number | null;
} {
  let sum = 0;
  let count = 0;
  for (const value of values) {
    if (value === null) continue;
    sum += value;
    count += 1;
  }
  if (count === 0) return { minutes: 0, ms: null };
  const average = sum / count;
  return {
    minutes: roundMinutes(average / 60_000),
    ms: Math.round(average),
  };
}

function compareFailures(
  left: ReportFailureRow,
  right: ReportFailureRow,
): number {
  const leftMs = parseTimestampMs(left.createdAt);
  const rightMs = parseTimestampMs(right.createdAt);
  if (leftMs !== null && rightMs !== null && leftMs !== rightMs) {
    return leftMs - rightMs;
  }
  if (leftMs === null && rightMs !== null) return 1;
  if (leftMs !== null && rightMs === null) return -1;
  return left.id.localeCompare(right.id);
}

function cleanId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function cleanName(value: string | null | undefined): string | null {
  return cleanId(value);
}

/**
 * Groups failures by workflow id and ranks the top five by count, breaking
 * ties by workflow id ascending. Blank workflow ids are ignored.
 */
export function buildTopWorkflows(
  failures: readonly ReportFailureRow[],
  limit = TOP_WORKFLOW_LIMIT,
): WeeklyTopWorkflow[] {
  const ordered = [...failures].sort(compareFailures);
  const groups = new Map<string, { count: number; name: string | null }>();
  for (const failure of ordered) {
    const workflowId = cleanId(failure.workflowId);
    if (workflowId === null) continue;
    const name = cleanName(failure.workflowName);
    const group = groups.get(workflowId) ?? { count: 0, name: null };
    group.count += 1;
    if (group.name === null && name !== null) group.name = name;
    groups.set(workflowId, group);
  }
  return [...groups.entries()]
    .map(([workflowId, group]) => ({
      workflowId,
      name: group.name ?? workflowId,
      failures: group.count,
    }))
    .sort(
      (left, right) =>
        right.failures - left.failures ||
        left.workflowId.localeCompare(right.workflowId),
    )
    .slice(0, Math.max(0, limit));
}

function replayOutcome(row: ReportReplayRow): string | null {
  return (
    normalizeReplayOutcome(row.outcome) ?? normalizeReplayOutcome(row.status)
  );
}

/** Counts passed and terminal replays; queued/pending rows are ignored. */
export function computeReplayAccuracy(replays: readonly ReportReplayRow[]): {
  accuracy: number;
  passed: number;
  total: number;
} {
  let passed = 0;
  let total = 0;
  for (const row of replays) {
    const outcome = replayOutcome(row);
    if (outcome === null) continue;
    total += 1;
    if (outcome === "passed") passed += 1;
  }
  return {
    accuracy: total === 0 ? 0 : roundRate(passed / total),
    passed,
    total,
  };
}

interface BucketAccumulator {
  info: IsoWeekInfo;
  failures: number;
  fixed: number;
  mttr: Array<number | null>;
}

/** Groups failures into ISO weeks, newest first. */
function buildWeeklyBuckets(
  failures: readonly ReportFailureRow[],
): WeeklyReportBucket[] {
  const buckets = new Map<string, BucketAccumulator>();
  for (const failure of failures) {
    const info = isoWeekFor(failure.createdAt);
    if (info === null) continue;
    const bucket = buckets.get(info.week) ?? {
      info,
      failures: 0,
      fixed: 0,
      mttr: [],
    };
    bucket.failures += 1;
    if (isFixedStatus(failure.status)) bucket.fixed += 1;
    bucket.mttr.push(effectiveMttrMs(failure.mttrMs));
    buckets.set(info.week, bucket);
  }
  return [...buckets.values()]
    .sort(
      (left, right) =>
        right.info.weekStart.localeCompare(left.info.weekStart) ||
        right.info.week.localeCompare(left.info.week),
    )
    .map((bucket) => {
      const mttr = averageMttr(bucket.mttr);
      return {
        week: bucket.info.week,
        weekStart: bucket.info.weekStart,
        failures: bucket.failures,
        fixed: bucket.fixed,
        fixRate:
          bucket.failures === 0
            ? 0
            : roundRate(bucket.fixed / bucket.failures),
        mttrMinutes: mttr.minutes,
        mttrMs: mttr.ms,
      };
    });
}

export interface BuildWeeklyReportInput {
  failures: readonly ReportFailureRow[];
  replays: readonly ReportReplayRow[];
  now?: Date | string | number;
}

/** Builds the tenant weekly report from loaded failure/replay rows. */
export function buildWeeklyReport(
  input: BuildWeeklyReportInput,
): WeeklyReport {
  const current = currentWeek(input.now ?? new Date());
  const failures = input.failures;
  const fixed = failures.filter((failure) =>
    isFixedStatus(failure.status),
  ).length;
  const mttr = averageMttr(
    failures.map((failure) => effectiveMttrMs(failure.mttrMs)),
  );
  const replay = computeReplayAccuracy(input.replays);
  return {
    week: current.week,
    weekStart: current.weekStart,
    failures: failures.length,
    fixed,
    fixRate: failures.length === 0 ? 0 : roundRate(fixed / failures.length),
    mttrMinutes: mttr.minutes,
    mttrMs: mttr.ms,
    replayAccuracy: replay.accuracy,
    replayPassed: replay.passed,
    replayTotal: replay.total,
    topWorkflows: buildTopWorkflows(failures),
    weeks: buildWeeklyBuckets(failures),
  };
}
