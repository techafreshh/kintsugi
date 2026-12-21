import type React from "react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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

/** Four metric KPI cards derived from the renderer snapshot. */
export function BenchSummaryCards({
  report,
}: {
  report: BenchReport;
}): React.ReactElement {
  return (
    <section
      aria-label="WorkflowBench metrics"
      className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4"
    >
      {report.metrics.map((metric) => (
        <Card key={metric.name} className="min-w-0">
          <CardHeader className="gap-1.5">
            <CardTitle
              render={<h2 />}
              className="text-xs font-medium tracking-wide text-muted-foreground uppercase"
            >
              {metricLabel(metric.name, metric.label)}
            </CardTitle>
            <p className="break-words font-mono text-2xl font-semibold tabular-nums text-foreground">
              {formatMetricValue(metric)}
            </p>
            <CardDescription className="text-xs text-pretty">
              <code translate="no" className="font-mono text-foreground">
                {metric.name}
              </code>{" "}
              · {metricDetail(metric, report)}
            </CardDescription>
          </CardHeader>
        </Card>
      ))}
    </section>
  );
}
