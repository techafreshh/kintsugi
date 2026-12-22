/** Presentation formatting for the overview screen (issue #412). */
import type {
  OverviewCounters,
  OverviewFailureItem,
  OverviewInstance,
} from "./types.js";

const COUNT_FORMATTER = new Intl.NumberFormat("en-US");
const MINUTES_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

export const COUNTER_LABELS = [
  "Failures (24h)",
  "Failures (7d)",
  "Fix-ready",
  "Replay passed",
  "Verified",
  "MTTR",
] as const;

export const COUNTER_HINTS = {
  failures24h: "Recorded in the last 24 hours",
  failures7d: "Recorded in the last 7 days",
  fixReady: "Patched or awaiting approval",
  verified: "Verified after publish",
  mttr: "Mean time to verified repair",
} as const;

/** Formats an integer count with locale grouping; invalid values become 0. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return COUNT_FORMATTER.format(Math.max(0, Math.round(value)));
}

/** Formats MTTR as minutes, or an em dash when no repair has a duration. */
export function formatMttr(
  counters: Pick<OverviewCounters, "mttrMs" | "mttrMinutes">,
): string {
  const hasMs = counters.mttrMs !== null;
  const hasMinutes =
    Number.isFinite(counters.mttrMinutes) && counters.mttrMinutes > 0;
  if (!hasMs && !hasMinutes) return "—";
  const minutes =
    Number.isFinite(counters.mttrMinutes) && counters.mttrMinutes > 0
      ? counters.mttrMinutes
      : 0;
  return `${MINUTES_FORMATTER.format(minutes)} min`;
}

/** One-line description for the replay-passed counter card. */
export function formatReplayHint(passed: number, total: number): string {
  if (!Number.isFinite(total) || total <= 0) {
    return "No terminal replays yet";
  }
  return `${formatCount(passed)} of ${formatCount(total)} terminal replays passed`;
}

/** Display name for a workflow row, falling back to its id. */
export function workflowLabel(
  name: string | null | undefined,
  workflowId: string | null | undefined,
): string {
  const trimmedName = name?.trim() ?? "";
  if (trimmedName !== "") return trimmedName;
  const trimmedId = workflowId?.trim() ?? "";
  return trimmedId !== "" ? trimmedId : "Unknown workflow";
}

/** Display name for a failure row derived from its workflow fields. */
export function failureTitle(
  item: Pick<OverviewFailureItem, "workflowName" | "workflowId">,
): string {
  return workflowLabel(item.workflowName, item.workflowId);
}

/** Display label for one instance option, falling back to its id. */
export function instanceLabel(
  instance: Pick<OverviewInstance, "id" | "label">,
): string {
  const trimmed = instance.label.trim();
  return trimmed !== "" ? trimmed : instance.id;
}

/** Resolves an instance id against the overview instance list. */
export function instanceLabelById(
  id: string | null | undefined,
  instances: readonly OverviewInstance[],
): string {
  const trimmed = id?.trim() ?? "";
  if (trimmed === "") return "—";
  const found = instances.find((instance) => instance.id === trimmed);
  return found === undefined ? trimmed : instanceLabel(found);
}
