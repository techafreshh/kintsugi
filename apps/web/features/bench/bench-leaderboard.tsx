import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatCostUsd,
  formatCount,
  formatLatencyMs,
  formatRatioPercent,
} from "./format";
import type { BenchLeaderboardEntry } from "./types";

/**
 * Public leaderboard v0: one candidate row with the four required metric
 * columns. The coss Table wrapper owns horizontal scrolling as a safety net
 * while compact mobile padding keeps all columns in view at 390px.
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
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Leaderboard v0
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono">
            WorkflowBench v0
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Golden dataset {datasetVersion === "" ? "v1" : datasetVersion} ·
          threshold {formatRatioPercent(threshold)} ·{" "}
          {formatCount(totalCases)} cases. Columns show the four public
          benchmark metrics.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        {entries.length === 0 ? (
          <p className="px-4 py-5 text-xs text-pretty text-muted-foreground">
            No leaderboard entries in this snapshot yet. Run npm run bench to
            produce the first result.
          </p>
        ) : (
          <Table aria-label="WorkflowBench v0 leaderboard">
            <TableHeader>
              <TableRow>
                <TableHead
                  scope="col"
                  className="h-9 px-1 text-[11px] sm:px-2.5"
                >
                  Candidate
                </TableHead>
                <TableHead
                  scope="col"
                  translate="no"
                  className="h-9 px-1 text-right font-mono text-[10px] tabular-nums sm:px-2.5 sm:text-[11px]"
                >
                  repair_success
                </TableHead>
                <TableHead
                  scope="col"
                  translate="no"
                  className="h-9 px-1 text-right font-mono text-[10px] tabular-nums sm:px-2.5 sm:text-[11px]"
                >
                  safety
                </TableHead>
                <TableHead
                  scope="col"
                  translate="no"
                  className="h-9 px-1 text-right font-mono text-[10px] tabular-nums sm:px-2.5 sm:text-[11px]"
                >
                  cost
                </TableHead>
                <TableHead
                  scope="col"
                  translate="no"
                  className="h-9 px-1 text-right font-mono text-[10px] tabular-nums sm:px-2.5 sm:text-[11px]"
                >
                  latency_ms
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry, index) => (
                <TableRow key={`${entry.entry}-${index}`}>
                  <TableCell className="whitespace-normal px-1 py-2.5 align-top sm:px-2.5">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span
                        translate="no"
                        className="break-words text-[13px] font-medium text-foreground"
                      >
                        {entry.entry}
                      </span>
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <Badge
                          variant={entry.ok ? "success" : "warning"}
                          size="sm"
                        >
                          {entry.ok ? "Pass" : "Below threshold"}
                        </Badge>
                        <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                          {formatCount(entry.passed_cases)}/
                          {formatCount(entry.total_cases)}
                        </span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="px-1 py-2.5 text-right align-top font-mono text-xs tabular-nums text-foreground sm:px-2.5">
                    {formatRatioPercent(entry.repair_success)}
                  </TableCell>
                  <TableCell className="px-1 py-2.5 text-right align-top font-mono text-xs tabular-nums text-foreground sm:px-2.5">
                    {formatRatioPercent(entry.safety)}
                  </TableCell>
                  <TableCell className="px-1 py-2.5 text-right align-top font-mono text-xs tabular-nums text-foreground sm:px-2.5">
                    {formatCostUsd(entry.cost)}
                  </TableCell>
                  <TableCell className="px-1 py-2.5 text-right align-top font-mono text-xs tabular-nums text-foreground sm:px-2.5">
                    {formatLatencyMs(entry.latency_ms)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardPanel>
    </Card>
  );
}
