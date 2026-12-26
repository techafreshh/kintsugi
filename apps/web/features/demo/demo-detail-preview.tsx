import type React from "react";
import { TBadge, TCard, toTBadgeVariant } from "@/components/techa/kit";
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
      <TCard>
        <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
              Failure preview
            </h2>
            <TBadge
              variant={toTBadgeVariant(failureStatusBadgeVariant(detail.status))}
              className="font-mono"
            >
              {failureStatusLabel(detail.status)}
            </TBadge>
          </div>
          <p className="text-pretty text-[13px]/[18px] break-words text-neutral-900/66 dark:text-neutral-100/66">
            {detail.errorMessage ??
              "Selected sample failure from the public demo workspace."}
          </p>
        </div>
        <div className="min-w-0 p-4 sm:p-6">
          <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <DetailMetaItem label="Failure">
              <span className="font-mono text-[12px]/[16px] break-all">
                {detail.id}
              </span>
            </DetailMetaItem>
            <DetailMetaItem label="Workflow">
              <span className="font-mono text-[12px]/[16px] break-all">
                {detail.workflowId ?? "—"}
              </span>
            </DetailMetaItem>
            <DetailMetaItem label="Execution">
              <span className="font-mono text-[12px]/[16px] break-all">
                {detail.executionId ?? "—"}
              </span>
            </DetailMetaItem>
            <DetailMetaItem label="Created">
              <time
                dateTime={detail.createdAt ?? undefined}
                className="font-mono text-[12px]/[16px] tabular-nums"
              >
                {formatTimestamp(detail.createdAt)}
              </time>
            </DetailMetaItem>
            {detail.verifiedAt !== null ? (
              <DetailMetaItem label="Verified">
                <time
                  dateTime={detail.verifiedAt}
                  className="font-mono text-[12px]/[16px] tabular-nums"
                >
                  {formatTimestamp(detail.verifiedAt)}
                </time>
              </DetailMetaItem>
            ) : null}
            {detail.mttrMs !== null ? (
              <DetailMetaItem label="MTTR">
                <span className="font-mono text-[12px]/[16px] tabular-nums">
                  {formatDuration(detail.mttrMs)}
                </span>
              </DetailMetaItem>
            ) : null}
          </dl>
        </div>
      </TCard>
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
