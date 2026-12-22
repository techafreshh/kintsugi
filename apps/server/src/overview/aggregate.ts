/**
 * Pure overview aggregation (issue #412): instance filtering, 24h/7d failure
 * windows, fix-ready/verified counters, recent feed and inbox slices. MTTR,
 * replay accuracy, and top workflows reuse the reports aggregate. No I/O.
 */
import { normalizeStatus } from "../failures/state-machine.js";
import { buildWeeklyReport } from "../reports/aggregate.js";
import { parseTimestampMs } from "../reports/weeks.js";
import type {
  OverviewCounters,
  OverviewData,
  OverviewFailureItem,
  OverviewFailureRow,
  OverviewInstance,
  OverviewReplayRow,
} from "./types.js";

export const FIX_READY_STATUSES = ["patched", "awaiting_approval"] as const;

export const INBOX_STATUSES = [
  "awaiting_approval",
  "patched",
  "diagnosed",
  "failed",
  "replay_failed",
  "flagged",
] as const;

export const RECENT_LIMIT = 10;
export const INBOX_LIMIT = 5;

const FIX_READY_SET = new Set<string>(FIX_READY_STATUSES);
const INBOX_SET = new Set<string>(INBOX_STATUSES);
const DAY_MS = 86_400_000;

function canonicalStatus(status: string): string {
  return (
    normalizeStatus(status) ??
    status.trim().toLowerCase().replace(/[\s-]+/g, "_")
  );
}

function compareRecent(
  left: OverviewFailureRow,
  right: OverviewFailureRow,
): number {
  const leftMs = parseTimestampMs(left.createdAt);
  const rightMs = parseTimestampMs(right.createdAt);
  if (leftMs !== null && rightMs !== null && leftMs !== rightMs) {
    return rightMs - leftMs;
  }
  if (leftMs === null && rightMs !== null) return 1;
  if (leftMs !== null && rightMs === null) return -1;
  return left.id.localeCompare(right.id);
}

function toFailureItem(row: OverviewFailureRow): OverviewFailureItem {
  return {
    id: row.id,
    instanceId: row.instanceId,
    workflowId: row.workflowId,
    workflowName: row.workflowName,
    status: canonicalStatus(row.status),
    errorMessage: row.errorMessage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function createdWithin(
  row: OverviewFailureRow,
  thresholdMs: number,
): boolean {
  const createdMs = parseTimestampMs(row.createdAt);
  return createdMs !== null && createdMs >= thresholdMs;
}

export interface BuildOverviewInput {
  failures: readonly OverviewFailureRow[];
  replays: readonly OverviewReplayRow[];
  instances: readonly OverviewInstance[];
  instanceId?: string | null;
  now?: Date | string | number;
}

/**
 * Builds the tenant dashboard overview for one optional instance filter.
 * The instance list is always returned in full for the switcher.
 */
export function buildOverview(input: BuildOverviewInput): OverviewData {
  const nowMs = parseTimestampMs(input.now ?? new Date()) ?? Date.now();
  const instanceId =
    typeof input.instanceId === "string" && input.instanceId.trim() !== ""
      ? input.instanceId.trim()
      : null;
  const failures =
    instanceId === null
      ? [...input.failures]
      : input.failures.filter((row) => row.instanceId === instanceId);
  const replays =
    instanceId === null
      ? [...input.replays]
      : input.replays.filter((row) => row.instanceId === instanceId);

  const report = buildWeeklyReport({ failures, replays, now: nowMs });
  const dayAgo = nowMs - DAY_MS;
  const weekAgo = nowMs - 7 * DAY_MS;

  let failures24h = 0;
  let failures7d = 0;
  let fixReady = 0;
  let verified = 0;
  for (const failure of failures) {
    if (createdWithin(failure, dayAgo)) failures24h += 1;
    if (createdWithin(failure, weekAgo)) failures7d += 1;
    const status = canonicalStatus(failure.status);
    if (FIX_READY_SET.has(status)) fixReady += 1;
    if (status === "verified") verified += 1;
  }

  const ordered = [...failures].sort(compareRecent);
  const recent = ordered.slice(0, RECENT_LIMIT).map(toFailureItem);
  const inbox = ordered
    .filter((failure) => INBOX_SET.has(canonicalStatus(failure.status)))
    .slice(0, INBOX_LIMIT)
    .map(toFailureItem);

  const counters: OverviewCounters = {
    failures24h,
    failures7d,
    fixReady,
    replayPassed: report.replayPassed,
    replayTotal: report.replayTotal,
    verified,
    mttrMinutes: report.mttrMinutes,
    mttrMs: report.mttrMs,
  };

  return {
    generatedAt: new Date(nowMs).toISOString(),
    instanceId,
    counters,
    topWorkflows: report.topWorkflows.map((workflow) => ({ ...workflow })),
    recent,
    inbox,
    instances: input.instances.map((instance) => ({ ...instance })),
  };
}
