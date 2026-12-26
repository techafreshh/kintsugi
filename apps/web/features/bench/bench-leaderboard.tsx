import type React from "react";
import DataTable1 from "@/components/techa/app-ui/data-table/DataTable1";
import { TBadge } from "@/components/techa/kit";
import {
  formatCostUsd,
  formatCount,
  formatLatencyMs,
  formatRatioPercent,
} from "./format";
import type { BenchLeaderboardEntry } from "./types";

/**
 * Public leaderboard v0 (Teacha `DataTable1`): one candidate row with the
 * four required metric columns; the shared table wrapper owns horizontal
 * scrolling as a safety net while compact mobile padding keeps columns in view.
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
    <DataTable1
      title="Leaderboard v0"
      description={`Golden dataset ${datasetVersion === "" ? "v1" : datasetVersion} · threshold ${formatRatioPercent(threshold)} · ${formatCount(totalCases)} cases. Columns show the four public benchmark metrics.`}
      badge="WorkflowBench v0"
      tableLabel="WorkflowBench v0 leaderboard"
      tableClassName="min-w-[44rem]"
      columns={[
        { key: "candidate", label: "Candidate" },
        { key: "repair_success", label: "repair_success", className: "text-right" },
        { key: "safety", label: "safety", className: "text-right" },
        { key: "cost", label: "cost", className: "text-right" },
        { key: "latency_ms", label: "latency_ms", className: "text-right" },
      ]}
      rows={entries.map((entry, index) => ({
        key: `${entry.entry}-${index}`,
        cells: [
          <div key="candidate" className="flex min-w-0 flex-col gap-1">
            <span
              translate="no"
              className="text-[13px]/[18px] font-[450] break-words text-neutral-900 dark:text-neutral-100"
            >
              {entry.entry}
            </span>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <TBadge variant={entry.ok ? "success" : "warning"}>
                {entry.ok ? "Pass" : "Below threshold"}
              </TBadge>
              <span className="font-mono text-[11px]/[16px] tabular-nums text-neutral-900/66 dark:text-neutral-100/66">
                {formatCount(entry.passed_cases)}/
                {formatCount(entry.total_cases)}
              </span>
            </div>
          </div>,
          <span
            key="repair_success"
            className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100"
          >
            {formatRatioPercent(entry.repair_success)}
          </span>,
          <span
            key="safety"
            className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100"
          >
            {formatRatioPercent(entry.safety)}
          </span>,
          <span
            key="cost"
            className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100"
          >
            {formatCostUsd(entry.cost)}
          </span>,
          <span
            key="latency_ms"
            className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100"
          >
            {formatLatencyMs(entry.latency_ms)}
          </span>,
        ],
      }))}
      emptyText="No leaderboard entries in this snapshot yet. Run npm run bench to produce the first result."
    />
  );
}
