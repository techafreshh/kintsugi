import type React from "react";
import {
  Badge,
  DataTable,
  Panel,
} from "@/components/techa/reui/kit";
import {
  formatCostUsd,
  formatCount,
  formatLatencyMs,
  formatRatioPercent,
} from "./format";
import type { BenchLeaderboardEntry } from "./types";

/**
 * Public leaderboard v0 in a ReUI data-grid panel: one candidate row with the
 * four required metric columns; the table wrapper owns horizontal scrolling.
 */
export function BenchLeaderboard({
  entries,
  datasetVersion,
  threshold,
  totalCases,
}: {
  entries: readonly BenchLeaderboardEntry[];
  datasetVersion: string;
  threshold: number;
  totalCases: number;
}): React.ReactElement {
  return (
    <Panel
      title="Leaderboard v0"
      description={`Golden dataset ${datasetVersion === "" ? "v1" : datasetVersion} · threshold ${formatRatioPercent(threshold)} · ${formatCount(totalCases)} cases. Columns show the four public benchmark metrics.`}
      badge={
        <Badge variant="outline" className="font-mono">
          WorkflowBench v0
        </Badge>
      }
      contentClassName="min-w-0"
    >
      {entries.length === 0 ? (
        <p className="text-muted-foreground text-pretty text-sm">
          No leaderboard entries in this snapshot yet. Run npm run bench to
          produce the first result.
        </p>
      ) : (
        <DataTable
          label="WorkflowBench v0 leaderboard"
          columns={[
            { key: "candidate", label: "Candidate" },
            {
              key: "repair_success",
              label: "repair_success",
              className: "text-right",
            },
            { key: "safety", label: "safety", className: "text-right" },
            { key: "cost", label: "cost", className: "text-right" },
            { key: "latency_ms", label: "latency_ms", className: "text-right" },
          ]}
          rows={entries.map((entry, index) => ({
            key: `${entry.entry}-${index}`,
            cells: [
              <div key="candidate" className="flex min-w-0 flex-col gap-1">
                <span translate="no" className="text-sm font-medium break-words">
                  {entry.entry}
                </span>
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <Badge variant={entry.ok ? "success-light" : "warning-light"}>
                    {entry.ok ? "Pass" : "Below threshold"}
                  </Badge>
                  <span className="text-muted-foreground font-mono text-[11px] tabular-nums">
                    {formatCount(entry.passed_cases)}/
                    {formatCount(entry.total_cases)}
                  </span>
                </div>
              </div>,
              <span
                key="repair_success"
                className="font-mono text-xs tabular-nums"
              >
                {formatRatioPercent(entry.repair_success)}
              </span>,
              <span key="safety" className="font-mono text-xs tabular-nums">
                {formatRatioPercent(entry.safety)}
              </span>,
              <span key="cost" className="font-mono text-xs tabular-nums">
                {formatCostUsd(entry.cost)}
              </span>,
              <span key="latency_ms" className="font-mono text-xs tabular-nums">
                {formatLatencyMs(entry.latency_ms)}
              </span>,
            ],
          }))}
          minWidthClassName="min-w-[44rem]"
        />
      )}
    </Panel>
  );
}
