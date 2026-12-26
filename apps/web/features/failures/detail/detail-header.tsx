import Link from "next/link";
import type React from "react";
import Monitoring3 from "@/components/techa/app-ui/monitoring/Monitoring3";
import {
  TBadge,
  buttonClass,
  toTBadgeVariant,
} from "@/components/techa/kit";
import { emptyValue, formatTimestamp } from "@/features/failures/format";
import {
  failureStatusBadgeVariant,
  failureStatusLabel,
} from "@/features/failures/list/status";
import { DetailMetaItem } from "./detail-meta";
import { formatDuration } from "./format";
import { FAILURES_BACK_PATH } from "./paths";
import { approvalReviewLink } from "./review-actions";
import type { FailureDetail } from "./types";

/** Failure header (Teacha `Monitoring3` incident header): identity, status, metadata grid, and approvals action. */
export function FailureDetailHeader({
  detail,
}: {
  detail: FailureDetail;
}): React.ReactElement {
  const reviewLink = approvalReviewLink(detail);

  const meta = (
    <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <DetailMetaItem label="Instance">
        <span className="font-mono text-[12px]/[16px] break-all">
          {emptyValue(detail.instanceId)}
        </span>
      </DetailMetaItem>
      <DetailMetaItem label="Workflow">
        <span className="font-mono text-[12px]/[16px] break-all">
          {emptyValue(detail.workflowId)}
        </span>
      </DetailMetaItem>
      <DetailMetaItem label="Execution">
        <span className="font-mono text-[12px]/[16px] break-all">
          {emptyValue(detail.executionId)}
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
      <DetailMetaItem label="Updated">
        <time
          dateTime={detail.updatedAt ?? undefined}
          className="font-mono text-[12px]/[16px] tabular-nums"
        >
          {formatTimestamp(detail.updatedAt)}
        </time>
      </DetailMetaItem>
      <DetailMetaItem label="MTTR">
        <span className="font-mono text-[12px]/[16px] tabular-nums">
          {formatDuration(detail.mttrMs)}
        </span>
      </DetailMetaItem>
      <DetailMetaItem label="Verified">
        {detail.verifiedAt !== null ? (
          <time
            dateTime={detail.verifiedAt}
            className="block font-mono text-[12px]/[16px] tabular-nums"
          >
            {formatTimestamp(detail.verifiedAt)}
          </time>
        ) : (
          <span className="font-mono text-[12px]/[16px]">—</span>
        )}
        {detail.verifiedExecutionId !== null ? (
          <span className="mt-1 block font-mono text-[12px]/[16px] break-all text-neutral-900/66 dark:text-neutral-100/66">
            {detail.verifiedExecutionId}
          </span>
        ) : null}
      </DetailMetaItem>
    </dl>
  );

  const actions = reviewLink.available ? (
    <Link
      href={reviewLink.href}
      className={buttonClass("primary", "sm")}
    >
      Review in approvals
    </Link>
  ) : (
    <>
      <button type="button" disabled className={buttonClass("primary", "sm")}>
        Review in approvals
      </button>
      <span className="text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
        {reviewLink.reason}
      </span>
    </>
  );

  return (
    <Monitoring3
      title="Failure detail"
      status={
        <TBadge variant={toTBadgeVariant(failureStatusBadgeVariant(detail.status))}>
          {failureStatusLabel(detail.status)}
        </TBadge>
      }
      id={detail.id}
      backHref={FAILURES_BACK_PATH}
      backLabel="Back to failures"
      errorMessage={detail.errorMessage}
      meta={meta}
      actions={actions}
    />
  );
}
