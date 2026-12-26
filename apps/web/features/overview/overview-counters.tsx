import type React from "react";
import {
  Card,
  CardContent,
  Icon,
  IconTile,
} from "@/components/techa/reui/kit";
import {
  COUNTER_HINTS,
  formatCount,
  formatMttr,
  formatReplayHint,
} from "./format";
import type { OverviewCounters as OverviewCountersData } from "./types";

interface CounterCard {
  label: string;
  value: string;
  hint: string;
  icon: string;
  tone: string;
}

/** Six server-computed KPI tiles in the ReUI Dashboard1 stat-card style. */
export function OverviewCounters({
  counters,
}: {
  counters: OverviewCountersData;
}): React.ReactElement {
  const cards: CounterCard[] = [
    {
      label: "Failures (24h)",
      value: formatCount(counters.failures24h),
      hint: COUNTER_HINTS.failures24h,
      icon: "CircleAlertIcon",
      tone: "text-chart-1",
    },
    {
      label: "Failures (7d)",
      value: formatCount(counters.failures7d),
      hint: COUNTER_HINTS.failures7d,
      icon: "ActivityIcon",
      tone: "text-chart-5",
    },
    {
      label: "Fix-ready",
      value: formatCount(counters.fixReady),
      hint: COUNTER_HINTS.fixReady,
      icon: "SettingsIcon",
      tone: "text-warning",
    },
    {
      label: "Replay passed",
      value: formatCount(counters.replayPassed),
      hint: formatReplayHint(counters.replayPassed, counters.replayTotal),
      icon: "PlayIcon",
      tone: "text-chart-2",
    },
    {
      label: "Verified",
      value: formatCount(counters.verified),
      hint: COUNTER_HINTS.verified,
      icon: "ShieldCheckIcon",
      tone: "text-success",
    },
    {
      label: "MTTR",
      value: formatMttr(counters),
      hint: COUNTER_HINTS.mttr,
      icon: "ClockIcon",
      tone: "text-chart-3",
    },
  ];

  return (
    <section aria-label="Overview counters" className="min-w-0">
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {cards.map((card) => (
          <Card key={card.label} className="min-w-0 gap-0 overflow-hidden py-0">
            <CardContent className="flex min-w-0 flex-col gap-3 p-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <IconTile
                  variant="soft"
                  size="sm"
                  className={card.tone}
                >
                  <Icon name={card.icon} size={16} />
                </IconTile>
                <p className="min-w-0 text-sm font-medium">{card.label}</p>
              </div>
              <p className="cn-font-heading text-2xl font-semibold tracking-tight tabular-nums break-words">
                {card.value}
              </p>
              <p className="text-muted-foreground mt-auto text-xs text-pretty">
                {card.hint}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}
