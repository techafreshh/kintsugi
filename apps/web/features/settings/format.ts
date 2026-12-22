/** Presentation helpers for the workspace settings screen (issue #351). */

const COUNT_FORMATTER = new Intl.NumberFormat("en-US");
const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB"] as const;

export type SettingsBadgeVariant =
  | "default"
  | "destructive"
  | "error"
  | "info"
  | "outline"
  | "secondary"
  | "success"
  | "warning";

/** Formats an integer count with locale grouping; invalid values become 0. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return COUNT_FORMATTER.format(Math.max(0, Math.round(value)));
}

/** Formats byte caps in binary units (`1048576` -> `1 MiB`). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const rounded = Math.round(bytes);
  if (rounded < 1024) return `${formatCount(rounded)} B`;
  let value = rounded;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const display =
    value >= 100 || Number.isInteger(value)
      ? formatCount(value)
      : value.toFixed(1).replace(/\.0$/, "");
  return `${display} ${BYTE_UNITS[unit]}`;
}

/** Formats a fixed-window duration in natural units. */
export function formatRateWindow(windowMs: number): string {
  if (!Number.isFinite(windowMs) || windowMs <= 0) return "0 ms";
  if (windowMs === 60_000) return "minute";
  if (windowMs === 1_000) return "second";
  if (windowMs % 60_000 === 0) {
    const minutes = windowMs / 60_000;
    return `${formatCount(minutes)} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  if (windowMs % 1_000 === 0) {
    const seconds = windowMs / 1_000;
    return `${formatCount(seconds)} ${seconds === 1 ? "second" : "seconds"}`;
  }
  return `${formatCount(windowMs)} ms`;
}

/** Formats a request cap and window as one readable rate label. */
export function formatRateLimit(rateLimit: number, windowMs: number): string {
  const limit = Number.isFinite(rateLimit) ? Math.max(0, Math.round(rateLimit)) : 0;
  return `${formatCount(limit)} requests per ${formatRateWindow(windowMs)}`;
}

/** Formats the retention window in days (`30` -> `30 days`). */
export function formatRetentionDays(days: number): string {
  const normalized = Number.isFinite(days) ? Math.max(0, Math.round(days)) : 0;
  if (normalized === 1) return "1 day";
  return `${formatCount(normalized)} days`;
}

/** Formats a poll interval/timeout in milliseconds with grouping. */
export function formatPollMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0 ms";
  return `${formatCount(ms)} ms`;
}

/** Formats a role label (`owner` -> `Owner`) without altering unknown roles. */
export function roleLabel(role: string): string {
  const canonical = role.trim().toLowerCase();
  if (canonical === "owner") return "Owner";
  if (canonical === "member") return "Member";
  if (canonical === "") return "Unknown";
  return canonical.charAt(0).toUpperCase() + canonical.slice(1);
}

export function roleBadgeVariant(role: string): SettingsBadgeVariant {
  const canonical = role.trim().toLowerCase();
  if (canonical === "owner") return "info";
  if (canonical === "member") return "secondary";
  return "outline";
}

export function channelLabel(
  channel: { name: string } | string | null | undefined,
): string {
  if (channel === null || channel === undefined) return "Unknown channel";
  const raw = typeof channel === "string" ? channel : channel.name;
  const trimmed = raw.trim();
  return trimmed === "" ? "Unknown channel" : trimmed;
}

export function channelBadgeVariant(enabled: boolean): SettingsBadgeVariant {
  return enabled ? "success" : "secondary";
}
