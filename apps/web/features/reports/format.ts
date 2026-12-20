/** Presentation formatting for the reports screen (issue #111). */

const COUNT_FORMATTER = new Intl.NumberFormat("en-US");
const PERCENT_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});
const MINUTES_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});
const DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

/** Formats an integer count with locale grouping; invalid values become 0. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return COUNT_FORMATTER.format(Math.max(0, Math.round(value)));
}

/** Formats a server-provided percentage value (`66.67` -> `66.7%`). */
export function formatRatePercent(percent: number): string {
  if (!Number.isFinite(percent)) return "0%";
  return `${PERCENT_FORMATTER.format(Math.max(0, percent))}%`;
}

/** Formats MTTR minutes in a compact monospace-friendly label. */
export function formatMinutes(minutes: number): string {
  if (!Number.isFinite(minutes)) return "0 min";
  return `${MINUTES_FORMATTER.format(Math.max(0, minutes))} min`;
}

/** Formats an ISO week label or returns an em dash when blank. */
export function formatWeekLabel(week: string | null | undefined): string {
  if (week === null || week === undefined || week.trim() === "") return "—";
  return week.trim();
}

/** Formats a UTC week start date (`2026-03-09` -> `Mar 9, 2026`). */
export function formatWeekStart(weekStart: string | null): string {
  if (weekStart === null || weekStart.trim() === "") return "—";
  const value = weekStart.trim();
  const parsed = Date.parse(
    value.includes("T") ? value : `${value}T00:00:00.000Z`,
  );
  if (!Number.isFinite(parsed)) return value;
  return DATE_FORMATTER.format(new Date(parsed));
}

/** One-line description for the failures KPI card. */
export function formatFailuresDetail(fixed: number, total: number): string {
  if (!Number.isFinite(total) || total <= 0) return "No failures recorded yet";
  return `${formatCount(fixed)} fixed of ${formatCount(total)} recorded`;
}

/** One-line description for the replay accuracy KPI card. */
export function formatReplayDetail(passed: number, total: number): string {
  if (!Number.isFinite(total) || total <= 0) {
    return "No terminal replays yet";
  }
  return `${formatCount(passed)} of ${formatCount(total)} terminal replays passed`;
}
