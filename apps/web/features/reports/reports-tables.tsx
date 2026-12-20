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
  formatCount,
  formatMinutes,
  formatRatePercent,
  formatWeekLabel,
  formatWeekStart,
} from "./format";
import type { WeeklyBucket, WeeklyTopWorkflow } from "./types";

/**
 * Top recurring workflows table. Wide content scrolls inside the coss Table
 * wrapper so the page itself never overflows on narrow viewports.
 */
export function TopWorkflowsTable({
  workflows,
}: {
  workflows: readonly WeeklyTopWorkflow[];
}): React.ReactElement {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Top recurring workflows
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {formatCount(workflows.length)}
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Workflows with the most recorded failures, capped at five and ranked
          across the tenant history.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        {workflows.length === 0 ? (
          <p className="px-4 py-5 text-xs text-pretty text-muted-foreground">
            No workflow failures recorded yet. Recurring workflows will rank
            here.
          </p>
        ) : (
          <Table aria-label="Top recurring workflows">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Workflow</TableHead>
                <TableHead scope="col" className="text-right">Failures</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {workflows.map((workflow) => (
                <TableRow key={workflow.workflowId}>
                  <TableCell className="whitespace-normal">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="break-words text-sm text-foreground">
                        {workflow.name}
                      </span>
                      {workflow.name !== workflow.workflowId ? (
                        <span
                          translate="no"
                          className="break-all font-mono text-xs text-muted-foreground"
                        >
                          {workflow.workflowId}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                    {formatCount(workflow.failures)}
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

/**
 * Weekly breakdown table built from the server `weeks[]` buckets (newest
 * first) with week, failures, fix rate, and MTTR.
 */
export function WeeklyBreakdownTable({
  weeks,
}: {
  weeks: readonly WeeklyBucket[];
}): React.ReactElement {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Weekly breakdown
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {formatCount(weeks.length)}{" "}
            {weeks.length === 1 ? "week" : "weeks"}
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          ISO weeks (Monday start, UTC), newest first, with failures, fix rate,
          and mean time to repair.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        {weeks.length === 0 ? (
          <p className="px-4 py-5 text-xs text-pretty text-muted-foreground">
            No failures have been bucketed into a week yet.
          </p>
        ) : (
          <Table aria-label="Weekly breakdown">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Week</TableHead>
                <TableHead scope="col" className="text-right">Failures</TableHead>
                <TableHead scope="col" className="text-right">Fix rate</TableHead>
                <TableHead scope="col" className="text-right">MTTR</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {weeks.map((bucket) => (
                <TableRow key={bucket.week}>
                  <TableCell>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span
                        translate="no"
                        className="font-mono text-xs tabular-nums text-foreground"
                      >
                        {formatWeekLabel(bucket.week)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatWeekStart(bucket.weekStart)}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                    {formatCount(bucket.failures)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                    {formatRatePercent(bucket.fixRatePercent)}
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                    {formatMinutes(bucket.mttrMinutes)}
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
