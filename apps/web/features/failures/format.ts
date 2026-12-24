/** Shared failure presentation helpers (UTC timestamps and empty values). */

const TIMESTAMP_FORMATTER = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/** Formats an ISO timestamp in UTC with an explicit suffix; dash when absent. */
export function formatTimestamp(value: string | null): string {
  if (value === null) return "—";
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  return `${TIMESTAMP_FORMATTER.format(new Date(ms))} UTC`;
}

/** Returns the value or an em dash when null or blank. */
export function emptyValue(value: string | null): string {
  return value === null || value.trim() === "" ? "—" : value;
}

/** Displays an instance label, falling back to its id and then an em dash. */
export function instanceDisplayLabel(
  label: string | null | undefined,
  instanceId: string | null | undefined,
): string {
  const trimmedLabel = label?.trim() ?? "";
  if (trimmedLabel !== "") return trimmedLabel;
  const trimmedId = instanceId?.trim() ?? "";
  return trimmedId !== "" ? trimmedId : "—";
}
