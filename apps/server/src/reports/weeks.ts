/**
 * Pure UTC ISO-week helpers (issue #111): Monday-start week labels
 * (`YYYY-Www`), week start dates, and tolerant timestamp parsing. No I/O.
 */

const DAY_MS = 86_400_000;

export interface IsoWeekInfo {
  /** ISO week label such as `2026-W11`. */
  week: string;
  /** Monday of the week as `YYYY-MM-DD` in UTC. */
  weekStart: string;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Parses Dates, epoch milliseconds, and date strings into finite UTC ms. */
export function parseTimestampMs(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/** Monday-based weekday (Monday=0 … Sunday=6). */
function mondayWeekday(date: Date): number {
  return (date.getUTCDay() + 6) % 7;
}

/** Returns the ISO week label and Monday start for a timestamp, or null. */
export function isoWeekFor(
  value: Date | string | number | null | undefined,
): IsoWeekInfo | null {
  const ms = parseTimestampMs(value);
  if (ms === null) return null;
  const day = startOfUtcDay(new Date(ms));
  const monday = new Date(day.getTime() - mondayWeekday(day) * DAY_MS);
  const thursday = new Date(monday.getTime() + 3 * DAY_MS);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const weekOneMonday = new Date(
    jan4.getTime() - mondayWeekday(jan4) * DAY_MS,
  );
  const week =
    Math.floor((monday.getTime() - weekOneMonday.getTime()) / (7 * DAY_MS)) + 1;
  const weekStart = `${monday.getUTCFullYear()}-${pad2(monday.getUTCMonth() + 1)}-${pad2(monday.getUTCDate())}`;
  return { week: `${isoYear}-W${pad2(week)}`, weekStart };
}

/** ISO week label (`YYYY-Www`) for a timestamp, or null when unparseable. */
export function isoWeekKey(
  value: Date | string | number | null | undefined,
): string | null {
  return isoWeekFor(value)?.week ?? null;
}

/** Monday start date (`YYYY-MM-DD`) for a timestamp, or null. */
export function isoWeekStartDate(
  value: Date | string | number | null | undefined,
): string | null {
  return isoWeekFor(value)?.weekStart ?? null;
}

/** Current UTC ISO week; throws only when handed an invalid clock value. */
export function currentWeek(
  now: Date | string | number = new Date(),
): IsoWeekInfo {
  const info = isoWeekFor(now);
  if (info === null) {
    throw new Error("currentWeek requires a valid date");
  }
  return info;
}
