/** Presentation formatting for the WorkflowBench v0 public screen (issue #117). */

const PERCENT_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});
const COUNT_FORMATTER = new Intl.NumberFormat("en-US");
const USD_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const METRIC_LABELS: Record<string, string> = {
  repair_success: "Repair success",
  safety: "Safety",
  cost: "Model cost",
  latency_ms: "Run latency",
};

/** Formats a 0–1 ratio as a compact percentage (`0.5` -> `50%`). */
export function formatRatioPercent(value: number): string {
  if (!Number.isFinite(value)) return "0%";
  return `${PERCENT_FORMATTER.format(Math.max(0, value) * 100)}%`;
}

/** Formats a USD cost with two decimal places. */
export function formatCostUsd(value: number): string {
  if (!Number.isFinite(value)) return "$0.00";
  return USD_FORMATTER.format(Math.max(0, value));
}

/** Formats wall-clock run latency in milliseconds. */
export function formatLatencyMs(value: number): string {
  if (!Number.isFinite(value)) return "0 ms";
  return `${COUNT_FORMATTER.format(Math.max(0, Math.round(value)))} ms`;
}

/** Formats an integer count with locale grouping. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return COUNT_FORMATTER.format(Math.max(0, Math.round(value)));
}

/** Friendly label for a metric identifier, with fallback for unknown names. */
export function metricLabel(name: string, fallback?: string): string {
  return METRIC_LABELS[name] ?? fallback ?? name;
}

/** Formats a metric by its stable identifier; unknown metrics stay numeric. */
export function formatMetricValue(metric: {
  name: string;
  value: number;
}): string {
  if (metric.name === "repair_success" || metric.name === "safety") {
    return formatRatioPercent(metric.value);
  }
  if (metric.name === "cost") return formatCostUsd(metric.value);
  if (metric.name === "latency_ms") return formatLatencyMs(metric.value);
  return formatCount(metric.value);
}
