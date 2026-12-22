import Link from "next/link";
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
import { formatCount, workflowLabel } from "./format";
import type { OverviewTopWorkflow } from "./types";

/** Top failing workflows ranked across tenant history, capped at five. */
export function OverviewTopWorkflows({
  workflows,
}: {
  workflows: readonly OverviewTopWorkflow[];
}): React.ReactElement {
  return (
    <section aria-label="Top failing workflows" className="min-w-0">
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="gap-1.5 border-b border-border">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle render={<h2 />} className="text-balance text-base">
              Top failing workflows
            </CardTitle>
            <Badge
              variant="outline"
              size="sm"
              className="font-mono tabular-nums"
            >
              {formatCount(workflows.length)}
            </Badge>
          </div>
          <CardDescription className="text-pretty">
            Workflows with the most recorded failures across the tenant
            history, capped at five.
          </CardDescription>
        </CardHeader>
        <CardPanel className="min-w-0 p-0">
          {workflows.length === 0 ? (
            <p className="px-4 py-5 text-sm text-pretty text-muted-foreground">
              No workflow failures recorded yet. Recurring workflows will rank
              here.
            </p>
          ) : (
            <Table aria-label="Top failing workflows">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Workflow</TableHead>
                  <TableHead scope="col" className="text-right">
                    Failures
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {workflows.map((workflow) => {
                  const name = workflowLabel(
                    workflow.name,
                    workflow.workflowId,
                  );
                  return (
                    <TableRow key={workflow.workflowId}>
                      <TableCell className="whitespace-normal">
                        <Link
                          href={`/app/failures?workflow=${encodeURIComponent(workflow.workflowId)}`}
                          className="flex min-w-0 flex-col gap-0.5 rounded-sm outline-none underline-offset-4 transition-colors motion-safe:duration-150 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
                        >
                          <span className="break-words text-sm text-foreground">
                            {name}
                          </span>
                          {name !== workflow.workflowId ? (
                            <span
                              translate="no"
                              className="break-all font-mono text-xs text-muted-foreground"
                            >
                              {workflow.workflowId}
                            </span>
                          ) : null}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                        {formatCount(workflow.failures)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardPanel>
      </Card>
    </section>
  );
}
