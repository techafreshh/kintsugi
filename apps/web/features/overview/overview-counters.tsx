import type React from "react";
import {
  StatTileGrid,
  type StatTile,
} from "@/components/techa/app-ui/dashboard/Dashboard3";
import {
  COUNTER_HINTS,
  formatCount,
  formatMttr,
  formatReplayHint,
} from "./format";
import type { OverviewCounters as OverviewCountersData } from "./types";

/** Six server-computed KPI tiles (Teacha `Dashboard3` stat grid). */
export function OverviewCounters({
  counters,
}: {
  counters: OverviewCountersData;
}): React.ReactElement {
  const tiles: StatTile[] = [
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
    <section aria-label="Overview counters" className="min-w-0">
      <StatTileGrid tiles={tiles} />
    </section>
  );
}
