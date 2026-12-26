import Link from "next/link";
import type React from "react";
import {
  Badge,
  DataTable,
  Panel,
} from "@/components/techa/reui/kit";
import { formatCount, workflowLabel } from "./format";
import type { OverviewTopWorkflow } from "./types";

/** Top failing workflows ranked across tenant history (ReUI data-grid table). */
export function OverviewTopWorkflows({
  workflows,
}: {
  workflows: readonly OverviewTopWorkflow[];
}): React.ReactElement {
  const rows = workflows.map((workflow, index) => {
    const name = workflowLabel(workflow.name, workflow.workflowId);
    return {
      key: workflow.workflowId,
      cells: [
        <span key="rank" className="text-muted-foreground font-mono text-xs tabular-nums">
          {index + 1}
        </span>,
        <span key="name" className="flex min-w-0 flex-col">
          <Link
            href={`/app/failures?workflow=${encodeURIComponent(workflow.workflowId)}`}
            className="cn-font-heading max-w-[14rem] truncate text-sm font-medium underline-offset-4 hover:underline"
          >
            {name}
          </Link>
          {name !== workflow.workflowId ? (
            <span className="text-muted-foreground max-w-[14rem] truncate font-mono text-[11px]">
              {workflow.workflowId}
            </span>
          ) : null}
        </span>,
        <span key="value" className="font-mono text-sm font-medium tabular-nums">
          {formatCount(workflow.failures)}
        </span>,
      ],
    };
  });

  return (
    <section aria-label="Top failing workflows" className="min-w-0">
      <Panel
        title="Top failing workflows"
        description="Workflows with the most recorded failures across the tenant history, capped at five."
        badge={
          <Badge variant="outline" className="font-mono">
            {formatCount(workflows.length)}
          </Badge>
        }
        contentClassName="flex min-w-0 flex-col gap-3"
      >
        {rows.length === 0 ? (
          <p className="text-muted-foreground text-pretty text-sm">
            No workflow failures recorded yet. Recurring workflows will rank
            here.
          </p>
        ) : (
          <DataTable
            label="Top failing workflows"
            columns={[
              { key: "rank", label: "#" },
              { key: "workflow", label: "Workflow" },
              { key: "failures", label: "Failures" },
            ]}
            rows={rows}
            minWidthClassName="min-w-[20rem]"
          />
        )}
      </Panel>
    </section>
  );
}
