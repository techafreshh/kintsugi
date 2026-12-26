import type React from "react";
import {
  Badge,
  ButtonLink,
  DataTable,
  Panel,
} from "@/components/techa/reui/kit";
import {
  formatCount,
  formatMinutes,
  formatRatePercent,
  formatWeekLabel,
  formatWeekStart,
} from "./format";
import type { WeeklyBucket, WeeklyTopWorkflow } from "./types";

/**
 * Top recurring workflows table in a ReUI data-grid panel.
 */
export function TopWorkflowsTable({
  workflows,
}: {
  workflows: readonly WeeklyTopWorkflow[];
}): React.ReactElement {
  return (
    <Panel
      title="Top recurring workflows"
      description="Workflows with the most recorded failures, capped at five and ranked across the tenant history."
      badge={
        <Badge variant="outline" className="font-mono">
          {formatCount(workflows.length)}
        </Badge>
      }
    >
      {workflows.length === 0 ? (
        <p className="text-muted-foreground text-pretty text-sm">
          No workflow failures recorded yet. Recurring workflows will rank here.
        </p>
      ) : (
        <DataTable
          label="Top recurring workflows"
          columns={[
            { key: "workflow", label: "Workflow" },
            { key: "failures", label: "Failures", className: "text-right" },
          ]}
          rows={workflows.map((workflow) => ({
            key: workflow.workflowId,
            cells: [
              <div key="workflow" className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm break-words">{workflow.name}</span>
                {workflow.name !== workflow.workflowId ? (
                  <span
                    translate="no"
                    className="text-muted-foreground font-mono text-xs break-all"
                  >
                    {workflow.workflowId}
                  </span>
                ) : null}
              </div>,
              <span
                key="failures"
                className="font-mono text-xs tabular-nums"
              >
                {formatCount(workflow.failures)}
              </span>,
            ],
          }))}
          minWidthClassName="min-w-[22rem]"
        />
      )}
    </Panel>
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
    <Panel
      title="Weekly breakdown"
      description="ISO weeks (Monday start, UTC), newest first, with failures, fix rate, and mean time to repair."
      badge={
        <Badge variant="outline" className="font-mono">
          {formatCount(weeks.length)} {weeks.length === 1 ? "week" : "weeks"}
        </Badge>
      }
    >
      {weeks.length === 0 ? (
        <p className="text-muted-foreground text-pretty text-sm">
          No failures have been bucketed into a week yet.
        </p>
      ) : (
        <DataTable
          label="Weekly breakdown"
          columns={[
            { key: "week", label: "Week" },
            { key: "failures", label: "Failures", className: "text-right" },
            { key: "fix-rate", label: "Fix rate", className: "text-right" },
            { key: "mttr", label: "MTTR", className: "text-right" },
          ]}
          rows={weeks.map((bucket) => ({
            key: bucket.week,
            cells: [
              <div key="week" className="flex min-w-0 flex-col gap-0.5">
                <span
                  translate="no"
                  className="font-mono text-xs tabular-nums"
                >
                  {formatWeekLabel(bucket.week)}
                </span>
                <span className="text-muted-foreground text-xs">
                  {formatWeekStart(bucket.weekStart)}
                </span>
              </div>,
              <span key="failures" className="font-mono text-xs tabular-nums">
                {formatCount(bucket.failures)}
              </span>,
              <span key="fix-rate" className="font-mono text-xs tabular-nums">
                {formatRatePercent(bucket.fixRatePercent)}
              </span>,
              <span key="mttr" className="font-mono text-xs tabular-nums">
                {formatMinutes(bucket.mttrMinutes)}
              </span>,
            ],
          }))}
          minWidthClassName="min-w-[28rem]"
        />
      )}
    </Panel>
  );
}
