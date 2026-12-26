import type React from "react";
import { TBadge, TCard } from "@/components/techa/kit";
import { DiagnosisCard } from "@/features/failures/detail/diagnosis-card";
import { PatchDiffBody } from "@/features/failures/detail/patch-diff";
import { ReplayCard } from "@/features/failures/detail/replay-card";
import { approvalDiffCountLabel } from "./format";
import type { ApprovalQueueItem } from "./types";

/**
 * Inline review surface for one approval row (issue #417, Techa cards):
 * diagnosis and evidence, side-by-side diff with ops fallback, and the latest
 * replay report. It omits patch status/risk badges already shown by ApprovalRow.
 */
export function ApprovalReview({
  item,
}: {
  item: ApprovalQueueItem;
}): React.ReactElement {
  const diffCount =
    item.diff.changed.length + item.diff.added.length + item.diff.removed.length;
  return (
    <div className="flex min-w-0 flex-col gap-3" data-slot="approval-review">
      <DiagnosisCard diagnosis={item.diagnosis} refusalReason={null} />
      <TCard>
        <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
              Side-by-side diff
            </h3>
            <TBadge variant="outline" className="font-mono">
              {approvalDiffCountLabel(diffCount)}
            </TBadge>
          </div>
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            Before and after values for each changed node, falling back to
            allowlisted operations.
          </p>
        </div>
        <div className="min-w-0 p-4 sm:p-6">
          <PatchDiffBody diff={item.diff} ops={item.ops} />
        </div>
      </TCard>
      <ReplayCard replays={item.replay === null ? [] : [item.replay]} />
    </div>
  );
}
