/**
 * Post-publish verification selection rules (issue #101): tolerant execution
 * list normalization, successful execution selection, MTTR calculation, and
 * the 24-hour verification window check. Pure domain helpers.
 */
import type { VerifyExecutionSummary } from "./types.js";

type UnknownRecord = Record<string, unknown>;

const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed === "" || !/^[{[]/.test(trimmed)) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function nonEmpty(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function toSummary(entry: unknown): VerifyExecutionSummary | null {
  if (!isRecord(entry)) return null;
  const id = nonEmpty(entry.id ?? entry.executionId ?? entry.execution_id);
  if (id === null) return null;
  const statusRaw = nonEmpty(entry.status);
  const finished =
    typeof entry.finished === "boolean"
      ? entry.finished
      : typeof entry.done === "boolean"
        ? entry.done
        : null;
  let status = statusRaw === null ? null : statusRaw.toLowerCase();
  if (status === null && (entry.success === true || entry.ok === true)) {
    status = "success";
  }
  return {
    id,
    workflowId: nonEmpty(entry.workflowId ?? entry.workflow_id),
    status,
    finished,
    startedAt: nonEmpty(entry.startedAt ?? entry.started_at),
    stoppedAt: nonEmpty(entry.stoppedAt ?? entry.stopped_at),
  };
}

function collectionFrom(payload: unknown): unknown[] {
  const parsed = parseMaybeJson(payload);
  if (Array.isArray(parsed)) return parsed;
  if (!isRecord(parsed)) return [];
  for (const key of ["data", "executions", "items", "results", "rows"]) {
    if (Array.isArray(parsed[key])) return parsed[key] as unknown[];
    if (isRecord(parsed[key])) {
      const nested = parsed[key] as UnknownRecord;
      for (const nestedKey of ["results", "data", "executions", "items"]) {
        if (Array.isArray(nested[nestedKey])) {
          return nested[nestedKey] as unknown[];
        }
      }
    }
  }
  return [];
}

export interface ExecutionPage {
  executions: VerifyExecutionSummary[];
  nextCursor: string | null;
}

function cursorFrom(parsed: unknown): string | null {
  if (!isRecord(parsed)) return null;
  for (const key of ["nextCursor", "next_cursor"]) {
    const value = parsed[key];
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed !== "") return trimmed;
    }
  }
  return null;
}

export function parseExecutionPage(payload: unknown): ExecutionPage {
  const parsed = parseMaybeJson(payload);
  const executions: VerifyExecutionSummary[] = [];
  for (const entry of collectionFrom(parsed)) {
    const summary = toSummary(entry);
    if (summary !== null) executions.push(summary);
  }
  return { executions, nextCursor: cursorFrom(parsed) };
}

export function normalizeExecutionList(payload: unknown): VerifyExecutionSummary[] {
  return parseExecutionPage(payload).executions;
}

export function isSuccessfulExecution(
  execution: VerifyExecutionSummary,
): boolean {
  if (execution.status === null) return false;
  return (
    execution.status === "success" ||
    execution.status === "succeeded" ||
    execution.status === "ok" ||
    execution.status === "completed"
  );
}

export function parseTimestampMs(value: string | null | undefined): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
}

export interface SelectExecutionOptions {
  workflowId?: string | null;
  publishedAt?: string | null;
  failureExecutionId?: string | null;
}

export interface SelectedExecution {
  execution: VerifyExecutionSummary;
  verifiedAt: string | null;
  timestampMs: number | null;
}

function executionTime(execution: VerifyExecutionSummary): number | null {
  return (
    parseTimestampMs(execution.stoppedAt) ??
    parseTimestampMs(execution.startedAt)
  );
}

export function selectVerificationExecution(
  executions: VerifyExecutionSummary[],
  options: SelectExecutionOptions = {},
): SelectedExecution | null {
  const failureExecutionId =
    typeof options.failureExecutionId === "string" &&
    options.failureExecutionId.trim() !== ""
      ? options.failureExecutionId.trim()
      : null;
  const workflowId =
    typeof options.workflowId === "string" && options.workflowId.trim() !== ""
      ? options.workflowId.trim()
      : null;
  const candidates = executions.filter((execution) => {
    if (!isSuccessfulExecution(execution)) return false;
    if (failureExecutionId !== null && execution.id === failureExecutionId) {
      return false;
    }
    if (
      workflowId !== null &&
      execution.workflowId !== null &&
      execution.workflowId !== workflowId
    ) {
      return false;
    }
    return true;
  });
  if (candidates.length === 0) return null;
  const publishedMs = parseTimestampMs(options.publishedAt ?? null);
  const withTimes = candidates.map((execution) => ({
    execution,
    timestampMs: executionTime(execution),
  }));
  let pool = withTimes;
  if (publishedMs !== null) {
    const atOrAfter = withTimes.filter(
      (entry) => entry.timestampMs !== null && entry.timestampMs >= publishedMs,
    );
    // Timed pre-publish successes never verify a new publication; only
    // untimed fixtures may fill in when no timestamped post-publish run exists.
    pool =
      atOrAfter.length > 0
        ? atOrAfter
        : withTimes.filter((entry) => entry.timestampMs === null);
  }
  if (pool.length === 0) return null;
  pool.sort((left, right) => {
    if (left.timestampMs === null && right.timestampMs === null) return 0;
    if (left.timestampMs === null) return 1;
    if (right.timestampMs === null) return -1;
    return left.timestampMs - right.timestampMs;
  });
  const chosen = pool[0]!;
  return {
    execution: chosen.execution,
    verifiedAt: chosen.execution.stoppedAt ?? chosen.execution.startedAt ?? null,
    timestampMs: chosen.timestampMs,
  };
}

export interface MttrInput {
  failureCreatedAt?: string | null;
  publishedAt?: string | null;
  verifiedAt: string;
}

export function computeMttrMs(input: MttrInput): number {
  const verifiedMs = parseTimestampMs(input.verifiedAt);
  if (verifiedMs === null) return 0;
  const baseMs =
    parseTimestampMs(input.failureCreatedAt ?? null) ??
    parseTimestampMs(input.publishedAt ?? null);
  if (baseMs === null) return 0;
  return Math.max(0, Math.round(verifiedMs - baseMs));
}

export function isVerificationWindowExpired(
  publishedAt: string | null | undefined,
  now: string | Date,
  windowMs: number = DEFAULT_WINDOW_MS,
): boolean {
  const publishedMs = parseTimestampMs(publishedAt ?? null);
  if (publishedMs === null) return false;
  const nowMs =
    now instanceof Date ? now.getTime() : parseTimestampMs(now);
  if (nowMs === null) return false;
  return nowMs - publishedMs > windowMs;
}

export { DEFAULT_WINDOW_MS };
