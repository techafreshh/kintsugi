import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  approvalDiffCountLabel,
  approvalDiffCounts,
  approvalOpCountLabel,
  approvalTargetLabels,
} from "./format";
import type { ApprovalQueueItem } from "./types";

/** Compact diff summary: counts as Badges plus wrapped monospace targets. */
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
        <Badge variant="outline" size="sm" className="font-mono tabular-nums">
          {approvalDiffCountLabel(counts.total)}
        </Badge>
        {counts.added > 0 ? (
          <Badge variant="success" size="sm" className="font-mono tabular-nums">
            +{counts.added} added
          </Badge>
        ) : null}
        {counts.removed > 0 ? (
          <Badge variant="error" size="sm" className="font-mono tabular-nums">
            -{counts.removed} removed
          </Badge>
        ) : null}
        {counts.changed > 0 ? (
          <Badge variant="warning" size="sm" className="font-mono tabular-nums">
            {counts.changed} changed
          </Badge>
        ) : null}
        {item.ops.length > 0 ? (
          <Badge
            variant="secondary"
            size="sm"
            className="font-mono tabular-nums"
          >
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
              <code className="inline-block max-w-full break-all rounded-md border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-xs text-foreground">
                {label}
              </code>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-2 text-pretty text-xs text-muted-foreground">
          No diff or operations were recorded for this patch.
        </p>
      )}
    </div>
  );
}
