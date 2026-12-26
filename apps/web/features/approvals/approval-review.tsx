import type React from "react";
import {
  Badge,
  Panel,
} from "@/components/techa/reui/kit";
import { DiagnosisCard } from "@/features/failures/detail/diagnosis-card";
import { PatchDiffBody } from "@/features/failures/detail/patch-diff";
import { PatchValidationResult } from "@/features/failures/detail/patch-validation";
import { ReplayCard } from "@/features/failures/detail/replay-card";
import { approvalDiffCountLabel } from "./format";
import type { ApprovalQueueItem } from "./types";

/**
 * Inline review surface for one approval row (issue #417): ReUI panels for
 * diagnosis and evidence, side-by-side diff with ops fallback, and the latest
 * replay report. Omits patch status/risk badges already shown by ApprovalRow.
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
      <Panel
        title="Side-by-side diff"
        description="Before and after values for each changed node, falling back to allowlisted operations."
        badge={
          <Badge variant="outline" className="font-mono">
            {approvalDiffCountLabel(diffCount)}
          </Badge>
        }
      >
        <PatchDiffBody diff={item.diff} ops={item.ops} />
      </Panel>
      <PatchValidationResult validation={item.validation} />
      <ReplayCard replays={item.replay === null ? [] : [item.replay]} />
    </div>
  );
}
