import type React from "react";
import {
  Badge,
  Panel,
  Timeline,
  TimelineContent,
  TimelineHeader,
  TimelineIndicator,
  TimelineItem,
  TimelineSeparator,
  TimelineTitle,
  badgeVariant,
} from "@/components/techa/reui/kit";
import { statusLabel } from "@/features/failures/list/status";
import { timelineStatusBadgeVariant } from "./format";
import type { FailureDetailTimelineNode } from "./types";

/** Execution timeline adapted from ReUI `Timeline1`: node, status, item counts, and errors. */
export function TimelineCard({
  nodes,
}: {
  nodes: readonly FailureDetailTimelineNode[];
}): React.ReactElement {
  return (
    <Panel
      title="Execution timeline"
      description="Redacted node-by-node execution order from the failing run."
      badge={
        <Badge variant="outline" className="font-mono">
          {nodes.length} nodes
        </Badge>
      }
    >
      {nodes.length === 0 ? (
        <div className="flex flex-col items-start gap-1.5">
          <Badge variant="secondary">Empty</Badge>
          <p className="text-muted-foreground text-pretty text-sm">
            No timeline was captured for this failure.
          </p>
        </div>
      ) : (
        <Timeline
          defaultValue={nodes.length}
          aria-label="Execution timeline"
          className="min-w-0"
        >
          {nodes.map((node, index) => (
            <TimelineItem key={`${node.name}-${index}`} step={index + 1}>
              <TimelineIndicator>
                <span className="bg-primary size-1.5 rounded-full" />
              </TimelineIndicator>
              <TimelineSeparator />
              <TimelineHeader>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <TimelineTitle className="min-w-0 break-words text-sm font-medium">
                    {node.name}
                  </TimelineTitle>
                  <Badge
                    variant={badgeVariant(timelineStatusBadgeVariant(node.status))}
                    className="font-mono"
                  >
                    {statusLabel(node.status)}
                  </Badge>
                  <span className="text-muted-foreground font-mono text-xs break-words">
                    {node.type}
                  </span>
                </div>
              </TimelineHeader>
              <TimelineContent>
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs">
                  <span>
                    In{" "}
                    <span className="text-foreground tabular-nums">
                      {node.itemsIn}
                    </span>
                  </span>
                  <span>
                    Out{" "}
                    <span className="text-foreground tabular-nums">
                      {node.itemsOut}
                    </span>
                  </span>
                </div>
                {node.errorMessage !== null ? (
                  <p className="border-destructive/25 bg-destructive/10 text-destructive-foreground mt-2 rounded-md border px-3 py-2 text-xs break-words whitespace-pre-wrap">
                    {node.errorMessage}
                  </p>
                ) : null}
              </TimelineContent>
            </TimelineItem>
          ))}
        </Timeline>
      )}
    </Panel>
  );
}
