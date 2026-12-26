import type React from "react";
import { Badge } from "@/components/techa/reui/kit";
import {
  approvalDiffCountLabel,
  approvalDiffCounts,
  approvalOpCountLabel,
  approvalTargetLabels,
} from "./format";
import type { ApprovalQueueItem } from "./types";

/** Compact diff summary: ReUI badges plus wrapped monospace targets. */
export function ApprovalDiffSummary({
  item,
}: {
  item: ApprovalQueueItem;
}): React.ReactElement {
  const counts = approvalDiffCounts(item.diff);
  const labels = approvalTargetLabels(item);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Badge variant="outline" className="font-mono">
          {approvalDiffCountLabel(counts.total)}
        </Badge>
        {counts.added > 0 ? (
          <Badge variant="success-light" className="font-mono">
            +{counts.added} added
          </Badge>
        ) : null}
        {counts.removed > 0 ? (
          <Badge variant="destructive-light" className="font-mono">
            -{counts.removed} removed
          </Badge>
        ) : null}
        {counts.changed > 0 ? (
          <Badge variant="warning-light" className="font-mono">
            {counts.changed} changed
          </Badge>
        ) : null}
        {item.ops.length > 0 ? (
          <Badge variant="secondary" className="font-mono">
            {approvalOpCountLabel(item.ops.length)}
          </Badge>
        ) : null}
      </div>
      {labels.length > 0 ? (
        <ul
          aria-label="Changed nodes and operations"
          className="flex min-w-0 list-none flex-wrap gap-1.5 p-0"
        >
          {labels.map((label) => (
            <li key={label} className="max-w-full">
              <code className="bg-muted/40 border-border inline-block max-w-full rounded-md border px-1.5 py-0.5 font-mono text-xs break-all">
                {label}
              </code>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-pretty text-xs">
          No diff or operations were recorded for this patch.
        </p>
      )}
    </div>
  );
}
