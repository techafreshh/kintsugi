"use client";

import type React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Badge,
  Panel,
} from "@/components/techa/reui/kit";
import { formatCount, formatRatePercent, formatWeekLabel } from "./format";
import type { WeeklyBucket } from "./types";

/** Weekly failures chart adapted from ReUI `Chart9` with Recharts + nova tokens. */
export function ReportsChart({
  weeks,
}: {
  weeks: readonly WeeklyBucket[];
}): React.ReactElement {
  const data = [...weeks]
    .reverse()
    .map((bucket) => ({
      week: formatWeekLabel(bucket.week),
      failures: bucket.failures,
      fixRate: bucket.fixRatePercent,
    }));

  return (
    <Panel
      title="Weekly failures"
      description="Recorded failures and fix rate by ISO week (Monday start, UTC), oldest to newest."
      badge={
        <Badge variant="outline" className="font-mono">
          {data.length} {data.length === 1 ? "week" : "weeks"}
        </Badge>
      }
    >
      {data.length === 0 ? (
        <p className="text-muted-foreground text-pretty text-sm">
          No failures have been bucketed into a week yet.
        </p>
      ) : (
        <div className="h-64 w-full min-w-0" aria-label="Weekly failures chart">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border)"
                vertical={false}
              />
              <XAxis
                dataKey="week"
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                minTickGap={12}
              />
              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
              />
              <Tooltip
                cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                contentStyle={{
                  backgroundColor: "var(--popover)",
                  borderColor: "var(--border)",
                  borderRadius: "var(--radius-md)",
                  color: "var(--popover-foreground)",
                  fontSize: 12,
                }}
                formatter={(value, name) => {
                  const numeric = Number(
                    Array.isArray(value) ? value[0] : value,
                  );
                  return name === "fixRate"
                    ? [formatRatePercent(numeric), "Fix rate"]
                    : [formatCount(numeric), "Failures"];
                }}
              />
              <Bar
                dataKey="failures"
                fill="var(--chart-1)"
                radius={[4, 4, 0, 0]}
                maxBarSize={48}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
}
