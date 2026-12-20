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
import { statusLabel } from "@/features/failures/list/status";
import { SectionEmptyState } from "./detail-states";
import { timelineStatusBadgeVariant } from "./format";
import type { FailureDetailTimelineNode } from "./types";

/** Redacted execution timeline card with per-node status and item counts. */
export function TimelineCard({
  nodes,
}: {
  nodes: readonly FailureDetailTimelineNode[];
}): React.ReactElement {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Execution timeline
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {nodes.length} nodes
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Redacted node-by-node execution order from the failing run.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        {nodes.length === 0 ? (
          <SectionEmptyState message="No timeline was captured for this failure." />
        ) : (
          <Table aria-label="Execution timeline">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Node</TableHead>
                <TableHead scope="col">Status</TableHead>
                <TableHead scope="col" className="text-right">
                  In
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Out
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {nodes.map((node, index) => (
                <TableRow key={`${node.name}-${index}`}>
                  <TableCell className="whitespace-normal align-top">
                    <span className="block break-words font-medium text-foreground">
                      {node.name}
                    </span>
                    <span className="block break-words font-mono text-xs text-muted-foreground">
                      {node.type}
                    </span>
                    {node.errorMessage !== null ? (
                      <span className="mt-1 block whitespace-pre-wrap break-words text-xs text-destructive-foreground">
                        {node.errorMessage}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="align-top">
                    <Badge
                      variant={timelineStatusBadgeVariant(node.status)}
                      size="sm"
                      className="font-mono"
                    >
                      {statusLabel(node.status)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right align-top font-mono text-xs tabular-nums">
                    {node.itemsIn}
                  </TableCell>
                  <TableCell className="text-right align-top font-mono text-xs tabular-nums">
                    {node.itemsOut}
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
