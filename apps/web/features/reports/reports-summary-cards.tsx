import type React from "react";
import {
  Card,
  CardContent,
  Icon,
  IconTile,
} from "@/components/techa/reui/kit";
import {
  formatCount,
  formatMinutes,
  formatRatePercent,
} from "./format";
import type { WeeklyReportSummary } from "./types";

interface SummaryCard {
  label: string;
  value: string;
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
      icon: "CircleAlertIcon",
      tone: "text-chart-1",
    },
    {
      label: "Fix rate",
      value: formatRatePercent(report.fixRatePercent),
      icon: "SettingsIcon",
      tone: "text-chart-4",
    },
    {
      label: "MTTR",
      value: formatMinutes(report.mttrMinutes),
      icon: "ClockIcon",
      tone: "text-chart-3",
    },
    {
      label: "Replay accuracy",
      value: formatRatePercent(report.replayAccuracyPercent),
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
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}
