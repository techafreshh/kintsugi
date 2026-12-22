import type React from "react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
}

/** Six server-computed KPI cards for the overview dashboard. */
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
    },
    {
      label: "Failures (7d)",
      value: formatCount(counters.failures7d),
      hint: COUNTER_HINTS.failures7d,
    },
    {
      label: "Fix-ready",
      value: formatCount(counters.fixReady),
      hint: COUNTER_HINTS.fixReady,
    },
    {
      label: "Replay passed",
      value: formatCount(counters.replayPassed),
      hint: formatReplayHint(counters.replayPassed, counters.replayTotal),
    },
    {
      label: "Verified",
      value: formatCount(counters.verified),
      hint: COUNTER_HINTS.verified,
    },
    {
      label: "MTTR",
      value: formatMttr(counters),
      hint: COUNTER_HINTS.mttr,
    },
  ];

  return (
    <section
      aria-label="Overview counters"
      className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
    >
      {cards.map((card) => (
        <Card key={card.label} className="min-w-0">
          <CardHeader className="gap-1.5 p-4">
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
              {card.hint}
            </CardDescription>
          </CardHeader>
        </Card>
      ))}
    </section>
  );
}
