import type React from "react";
import { TBadge } from "@/components/techa/kit";
import {
  approvalDiffCountLabel,
  approvalDiffCounts,
  approvalOpCountLabel,
  approvalTargetLabels,
} from "./format";
import type { ApprovalQueueItem } from "./types";

/** Compact diff summary: counts as Techa badges plus wrapped monospace targets. */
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
        <TBadge variant="outline" className="font-mono">
          {approvalDiffCountLabel(counts.total)}
        </TBadge>
        {counts.added > 0 ? (
          <TBadge variant="success" className="font-mono">
            +{counts.added} added
          </TBadge>
        ) : null}
        {counts.removed > 0 ? (
          <TBadge variant="error" className="font-mono">
            -{counts.removed} removed
          </TBadge>
        ) : null}
        {counts.changed > 0 ? (
          <TBadge variant="warning" className="font-mono">
            {counts.changed} changed
          </TBadge>
        ) : null}
        {item.ops.length > 0 ? (
          <TBadge variant="secondary" className="font-mono">
            {approvalOpCountLabel(item.ops.length)}
          </TBadge>
        ) : null}
      </div>
      {labels.length > 0 ? (
        <ul
          aria-label="Changed nodes and operations"
          className="flex min-w-0 list-none flex-wrap gap-1.5 p-0"
        >
          {labels.map((label) => (
            <li key={label} className="max-w-full">
              <code className="inline-block max-w-full rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/3 px-1.5 py-0.5 font-mono text-[12px]/[16px] break-all text-neutral-900 dark:border-neutral-100/8 dark:bg-neutral-100/3 dark:text-neutral-100">
                {label}
              </code>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-[var(--rb-r-sm,6px)] border border-dashed border-neutral-900/12 bg-neutral-900/3 px-3 py-2 text-pretty text-[12px]/[16px] text-neutral-900/66 dark:border-neutral-100/14 dark:bg-neutral-100/3 dark:text-neutral-100/66">
          No diff or operations were recorded for this patch.
        </p>
      )}
    </div>
  );
}
