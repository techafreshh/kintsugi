import type React from "react";
import {
  Card,
  CardContent,
  Icon,
  IconTile,
} from "@/components/techa/reui/kit";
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

const METRIC_ICONS: Record<string, string> = {
  repair_success: "CheckCircleIcon",
  safety: "ShieldCheckIcon",
  cost: "CircleDollarSignIcon",
  latency_ms: "ClockIcon",
};

const METRIC_TONES: Record<string, string> = {
  repair_success: "text-chart-2",
  safety: "text-success",
  cost: "text-warning",
  latency_ms: "text-chart-3",
};

/** Four metric KPI cards derived from the snapshot (ReUI Stats1 card style). */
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
        <Card key={metric.name} className="min-w-0 gap-0 overflow-hidden py-0">
          <CardContent className="flex min-w-0 flex-col gap-3 p-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <IconTile
                variant="soft"
                size="sm"
                className={METRIC_TONES[metric.name] ?? "text-primary"}
              >
                <Icon
                  name={METRIC_ICONS[metric.name] ?? "ActivityIcon"}
                  size={16}
                />
              </IconTile>
              <h2 className="min-w-0 text-xs font-medium tracking-wide uppercase">
                {metricLabel(metric.name, metric.label)}
              </h2>
            </div>
            <p className="cn-font-heading font-mono text-2xl font-semibold tracking-tight tabular-nums break-words">
              {formatMetricValue(metric)}
            </p>
            <p className="text-muted-foreground mt-auto text-pretty text-xs">
              <code translate="no" className="font-mono text-foreground">
                {metric.name}
              </code>{" "}
              · {metricDetail(metric, report)}
            </p>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}
