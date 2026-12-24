import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { DiagnosisCard } from "@/features/failures/detail/diagnosis-card";
import { PatchDiffBody } from "@/features/failures/detail/patch-diff";
import { PatchValidationResult } from "@/features/failures/detail/patch-validation";
import { ReplayCard } from "@/features/failures/detail/replay-card";
import { approvalDiffCountLabel } from "./format";
import type { ApprovalQueueItem } from "./types";

/**
 * Inline review surface for one approval row (issue #417): diagnosis and
 * evidence, side-by-side diff with ops fallback, and the latest replay report.
 * It deliberately omits patch status/risk badges already shown by ApprovalRow.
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
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="gap-1.5 border-b border-border">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle render={<h3 />} className="text-base">
              Side-by-side diff
            </CardTitle>
            <Badge
              variant="outline"
              size="sm"
              className="font-mono tabular-nums"
            >
              {approvalDiffCountLabel(diffCount)}
            </Badge>
          </div>
          <CardDescription className="text-pretty">
            Before and after values for each changed node, falling back to
            allowlisted operations.
          </CardDescription>
        </CardHeader>
        <CardPanel className="min-w-0 p-4 sm:p-6">
          <PatchDiffBody diff={item.diff} ops={item.ops} />
        </CardPanel>
      </Card>
      <PatchValidationResult validation={item.validation} />
      <ReplayCard replays={item.replay === null ? [] : [item.replay]} />
    </div>
  );
}
