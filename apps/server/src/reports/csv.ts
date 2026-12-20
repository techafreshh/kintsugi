/**
 * Weekly report CSV serialization (issue #111): stable header row and one
 * ISO-week row per bucket (newest first), with a zero current-week row when
 * the tenant has no failures yet. LF line endings, no browser involvement.
 */
import type { WeeklyReport } from "./types.js";

export const WEEKLY_CSV_HEADER = "week,failures,fix_rate,mttr_minutes";

export type WeeklyCsvReport = Pick<WeeklyReport, "week" | "weeks">;

function csvField(value: string | number): string {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function finiteNumberText(value: number): string {
  return Number.isFinite(value) ? String(value) : "0";
}

/** Serializes the report's weekly buckets with the exact stable header. */
export function serializeWeeklyCsv(report: WeeklyCsvReport): string {
  const lines: string[] = [WEEKLY_CSV_HEADER];
  if (report.weeks.length === 0) {
    const week = report.week.trim() === "" ? "current" : report.week;
    lines.push([csvField(week), "0", "0", "0"].join(","));
  } else {
    for (const bucket of report.weeks) {
      lines.push(
        [
          csvField(bucket.week),
          String(Math.max(0, Math.round(bucket.failures))),
          finiteNumberText(bucket.fixRate),
          finiteNumberText(bucket.mttrMinutes),
        ].join(","),
      );
    }
  }
  return `${lines.join("\n")}\n`;
}
