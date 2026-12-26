import type React from "react";
import {
  Card,
  CardContent,
  Icon,
  IconTile,
} from "@/components/techa/reui/kit";
import {
  formatCount,
  formatFailuresDetail,
  formatMinutes,
  formatRatePercent,
  formatReplayDetail,
} from "./format";
import type { WeeklyReportSummary } from "./types";

interface SummaryCard {
  label: string;
  value: string;
  detail: string;
  icon: string;
  tone: string;
}

/**
 * Four aggregate KPI cards backed only by server-computed report values
 * (ReUI `Stats1` card style): Failures, Fix rate, MTTR, and Replay accuracy.
 */
export function ReportsSummaryCards({
  report,
}: {
  report: WeeklyReportSummary;
}): React.ReactElement {
  const cards: SummaryCard[] = [
    {
      label: "Failures",
      value: formatCount(report.failures),
      detail: formatFailuresDetail(report.fixed, report.failures),
      icon: "CircleAlertIcon",
      tone: "text-chart-1",
    },
    {
      label: "Fix rate",
      value: formatRatePercent(report.fixRatePercent),
      detail:
        report.failures === 0
          ? "No failures to repair yet"
          : `${formatCount(report.fixed)} of ${formatCount(report.failures)} failures fixed`,
      icon: "SettingsIcon",
      tone: "text-chart-4",
    },
    {
      label: "MTTR",
      value: formatMinutes(report.mttrMinutes),
      detail: "Mean time to verified repair",
      icon: "ClockIcon",
      tone: "text-chart-3",
    },
    {
      label: "Replay accuracy",
      value: formatRatePercent(report.replayAccuracyPercent),
      detail: formatReplayDetail(report.replayPassed, report.replayTotal),
      icon: "PlayIcon",
      tone: "text-chart-2",
    },
  ];

  return (
    <section aria-label="Weekly report summary" className="min-w-0">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <Card key={card.label} className="min-w-0 gap-0 overflow-hidden py-0">
            <CardContent className="flex min-w-0 flex-col gap-3 p-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <IconTile variant="soft" size="sm" className={card.tone}>
                  <Icon name={card.icon} size={16} />
                </IconTile>
                <h2 className="min-w-0 text-sm font-medium">{card.label}</h2>
              </div>
              <p className="cn-font-heading text-2xl font-semibold tracking-tight tabular-nums break-words">
                {card.value}
              </p>
              <p className="text-muted-foreground mt-auto text-xs text-pretty">
                {card.detail}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}
