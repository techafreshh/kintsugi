import type React from "react";
import AgentActivity4 from "@/components/techa/app-ui/agent-activity/AgentActivity4";
import { toTBadgeVariant } from "@/components/techa/kit";
import { statusLabel } from "@/features/failures/list/status";
import { timelineStatusBadgeVariant } from "./format";
import type { FailureDetailTimelineNode } from "./types";

/** Redacted execution timeline card (Teacha `AgentActivity4` run-history table). */
export function TimelineCard({
  nodes,
}: {
  nodes: readonly FailureDetailTimelineNode[];
}): React.ReactElement {
  return (
    <AgentActivity4
      nodes={nodes.map((node, index) => ({
        key: `${node.name}-${index}`,
        name: node.name,
        type: node.type,
        statusLabel: statusLabel(node.status),
        statusTone: toTBadgeVariant(timelineStatusBadgeVariant(node.status)),
        errorMessage: node.errorMessage,
        itemsIn: node.itemsIn,
        itemsOut: node.itemsOut,
      }))}
    />
  );
}
