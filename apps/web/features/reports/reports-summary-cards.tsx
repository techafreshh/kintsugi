import type React from "react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  formatCount,
  formatFailuresDetail,
  formatMinutes,
  formatRatePercent,
  formatReplayDetail,
} from "./format";
import type { WeeklyReportSummary } from "./types";

interface SummaryCardDefinition {
  label: string;
  value: string;
  detail: string;
}

/**
 * Four aggregate KPI cards backed only by server-computed report values:
 * Failures, Fix rate, MTTR, and Replay accuracy.
 */
export function ReportsSummaryCards({
  report,
}: {
  report: WeeklyReportSummary;
}): React.ReactElement {
  const cards: SummaryCardDefinition[] = [
    {
      label: "Failures",
      value: formatCount(report.failures),
      detail: formatFailuresDetail(report.fixed, report.failures),
    },
    {
      label: "Fix rate",
      value: formatRatePercent(report.fixRatePercent),
      detail:
        report.failures === 0
          ? "No failures to repair yet"
          : `${formatCount(report.fixed)} of ${formatCount(report.failures)} failures fixed`,
    },
    {
      label: "MTTR",
      value: formatMinutes(report.mttrMinutes),
      detail: "Mean time to verified repair",
    },
    {
      label: "Replay accuracy",
      value: formatRatePercent(report.replayAccuracyPercent),
      detail: formatReplayDetail(report.replayPassed, report.replayTotal),
    },
  ];

  return (
    <section
      aria-label="Weekly report summary"
      className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      {cards.map((card) => (
        <Card key={card.label} className="min-w-0">
          <CardHeader className="gap-1.5">
            <CardTitle
              render={<h2 />}
              className="text-xs font-medium tracking-wide text-muted-foreground uppercase"
            >
              {card.label}
            </CardTitle>
            <p className="break-words font-mono text-2xl font-semibold tabular-nums text-foreground">
              {card.value}
            </p>
            <CardDescription className="text-xs text-pretty">
              {card.detail}
            </CardDescription>
          </CardHeader>
        </Card>
      ))}
    </section>
  );
}
