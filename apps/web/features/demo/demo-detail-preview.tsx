import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { DetailMetaItem } from "@/features/failures/detail/detail-meta";
import { DiagnosisCard } from "@/features/failures/detail/diagnosis-card";
import { formatDuration } from "@/features/failures/detail/format";
import { PatchCard } from "@/features/failures/detail/patch-card";
import { ReplayCard } from "@/features/failures/detail/replay-card";
import { TimelineCard } from "@/features/failures/detail/timeline-card";
import type { FailureDetail } from "@/features/failures/detail/types";
import { formatTimestamp } from "@/features/failures/format";
import {
  failureStatusBadgeVariant,
  failureStatusLabel,
} from "@/features/failures/list/status";

/**
 * Read-only failure preview (issue #109): a compact summary card followed by
 * the existing read-only timeline, diagnosis, patch diff, and replay cards.
 * It never imports the operator detail header or any action controls.
 */
export function DemoDetailPreview({
  detail,
}: {
  detail: FailureDetail;
}): React.ReactElement {
  return (
    <>
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="gap-1.5 border-b border-border">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle render={<h2 />} className="text-balance text-base">
              Failure preview
            </CardTitle>
            <Badge
              variant={failureStatusBadgeVariant(detail.status)}
              size="sm"
              className="font-mono"
            >
              {failureStatusLabel(detail.status)}
            </Badge>
          </div>
          <CardDescription className="text-pretty break-words">
            {detail.errorMessage ??
              "Selected sample failure from the public demo workspace."}
          </CardDescription>
        </CardHeader>
        <CardPanel className="min-w-0 p-4 sm:p-6">
          <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <DetailMetaItem label="Failure">
              <span className="break-all font-mono text-xs">{detail.id}</span>
            </DetailMetaItem>
            <DetailMetaItem label="Workflow">
              <span className="break-all font-mono text-xs">
                {detail.workflowId ?? "—"}
              </span>
            </DetailMetaItem>
            <DetailMetaItem label="Execution">
              <span className="break-all font-mono text-xs">
                {detail.executionId ?? "—"}
              </span>
            </DetailMetaItem>
            <DetailMetaItem label="Created">
              <time
                dateTime={detail.createdAt ?? undefined}
                className="font-mono text-xs tabular-nums"
              >
                {formatTimestamp(detail.createdAt)}
              </time>
            </DetailMetaItem>
            {detail.verifiedAt !== null ? (
              <DetailMetaItem label="Verified">
                <time
                  dateTime={detail.verifiedAt}
                  className="font-mono text-xs tabular-nums"
                >
                  {formatTimestamp(detail.verifiedAt)}
                </time>
              </DetailMetaItem>
            ) : null}
            {detail.mttrMs !== null ? (
              <DetailMetaItem label="MTTR">
                <span className="font-mono text-xs tabular-nums">
                  {formatDuration(detail.mttrMs)}
                </span>
              </DetailMetaItem>
            ) : null}
          </dl>
        </CardPanel>
      </Card>
      <TimelineCard nodes={detail.timeline} />
      <DiagnosisCard
        diagnosis={detail.diagnosis}
        refusalReason={detail.refusalReason}
      />
      <PatchCard patches={detail.patches} />
      <ReplayCard replays={detail.replays} />
    </>
  );
}
