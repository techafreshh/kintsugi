import type React from "react";
import RankedTable from "@/components/techa/app-ui/list/List11";
import { TBadge } from "@/components/techa/kit";
import { formatCount, workflowLabel } from "./format";
import type { OverviewTopWorkflow } from "./types";

/** Top failing workflows ranked across tenant history (Teacha `List11`). */
export function OverviewTopWorkflows({
  workflows,
}: {
  workflows: readonly OverviewTopWorkflow[];
}): React.ReactElement {
  const rows = workflows.map((workflow, index) => {
    const name = workflowLabel(workflow.name, workflow.workflowId);
    return {
      key: workflow.workflowId,
      rank: index + 1,
      href: `/app/failures?workflow=${encodeURIComponent(workflow.workflowId)}`,
      primary: name,
      secondary: name !== workflow.workflowId ? workflow.workflowId : undefined,
      value: formatCount(workflow.failures),
    };
  });

  return (
    <section aria-label="Top failing workflows" className="min-w-0">
      <RankedTable
        title="Top failing workflows"
        description="Workflows with the most recorded failures across the tenant history, capped at five."
        badge={
          <TBadge variant="outline" className="font-mono">
            {formatCount(workflows.length)}
          </TBadge>
        }
        tableLabel="Top failing workflows"
        primaryLabel="Workflow"
        valueLabel="Failures"
        rows={rows}
        emptyText="No workflow failures recorded yet. Recurring workflows will rank here."
      />
    </section>
  );
}
