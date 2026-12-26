import type React from "react";
import Stats1 from "@/components/techa/blocks/stats/Stats1";
import { formatCount, formatMetricValue, metricLabel } from "./format";
import type { BenchMetric, BenchReport } from "./types";

function metricDetail(metric: BenchMetric, report: BenchReport): string {
  switch (metric.name) {
    case "repair_success":
      return `${formatCount(report.passedCases)} of ${formatCount(report.totalCases)} golden cases passed`;
    case "safety":
      return "Zero cassette violations on every replay";
    case "cost":
      return "Deterministic rules, MockLLM, and local replay only";
    case "latency_ms":
      return "Wall-clock duration of the completed run";
    default:
      return metric.unit === "" ? "Benchmark metric" : `Measured in ${metric.unit}`;
  }
}

/** Four metric KPI cards derived from the renderer snapshot (Teacha blocks `Stats1`). */
export function BenchSummaryCards({
  report,
}: {
  report: BenchReport;
}): React.ReactElement {
  return (
    <Stats1
      metrics={report.metrics.map((metric) => ({
        name: metric.name,
        label: metricLabel(metric.name, metric.label),
        value: formatMetricValue(metric),
        detail: metricDetail(metric, report),
      }))}
    />
  );
}
