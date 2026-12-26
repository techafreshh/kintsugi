import type React from "react";
import {
  Badge,
  Button,
  ButtonLink,
  Callout,
  Card,
  CardContent,
  Icon,
  Separator,
  badgeVariant,
} from "@/components/techa/reui/kit";
import {
  emptyValue,
  formatTimestamp,
  instanceDisplayLabel,
} from "@/features/failures/format";
import {
  failureStatusBadgeVariant,
  failureStatusLabel,
} from "@/features/failures/list/status";
import { DetailMetaItem } from "./detail-meta";
import { FailureDismissControl } from "./dismiss-control";
import { formatDuration } from "./format";
import { FAILURES_BACK_PATH } from "./paths";
import { approvalReviewLink } from "./review-actions";
import type { FailureDetail } from "./types";

/** Failure header: identity, status, metadata grid, and failure actions. */
export function FailureDetailHeader({
  detail,
  preview,
  onDismissed,
}: {
  detail: FailureDetail;
  preview: boolean;
  onDismissed: (detail: FailureDetail) => void;
}): React.ReactElement {
  const reviewLink = approvalReviewLink(detail);

  const meta = (
    <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <DetailMetaItem label="Instance">
        <span className="text-xs break-all" title={detail.instanceId ?? undefined}>
          {instanceDisplayLabel(detail.instanceLabel, detail.instanceId)}
        </span>
      </DetailMetaItem>
      <DetailMetaItem label="Workflow">
        <span className="font-mono text-xs break-all">
          {emptyValue(detail.workflowId)}
        </span>
      </DetailMetaItem>
      <DetailMetaItem label="Execution">
        <span className="font-mono text-xs break-all">
          {emptyValue(detail.executionId)}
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
      <DetailMetaItem label="Updated">
        <time
          dateTime={detail.updatedAt ?? undefined}
          className="font-mono text-xs tabular-nums"
        >
          {formatTimestamp(detail.updatedAt)}
        </time>
      </DetailMetaItem>
      <DetailMetaItem label="MTTR">
        <span className="font-mono text-xs tabular-nums">
          {formatDuration(detail.mttrMs)}
        </span>
      </DetailMetaItem>
      <DetailMetaItem label="Verified">
        {detail.verifiedAt !== null ? (
          <time
            dateTime={detail.verifiedAt}
            className="block font-mono text-xs tabular-nums"
          >
            {formatTimestamp(detail.verifiedAt)}
          </time>
        ) : (
          <span className="font-mono text-xs">—</span>
        )}
        {detail.verifiedExecutionId !== null ? (
          <span className="text-muted-foreground mt-1 block font-mono text-xs break-all">
            {detail.verifiedExecutionId}
          </span>
        ) : null}
      </DetailMetaItem>
    </dl>
  );

  const actions = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {reviewLink.available ? (
        <ButtonLink href={reviewLink.href} variant="default" size="sm">
          Review in approvals
        </ButtonLink>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button type="button" disabled size="sm">
            Review in approvals
          </Button>
          <span className="text-muted-foreground text-pretty text-xs">
            {reviewLink.reason}
          </span>
        </div>
      )}
      <FailureDismissControl
        failureId={detail.id}
        status={detail.status}
        preview={preview}
        onDismissed={onDismissed}
      />
    </div>
  );

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardContent className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ButtonLink
              href={FAILURES_BACK_PATH}
              variant="ghost"
              size="sm"
              className="-ml-2"
            >
              <Icon name="ArrowLeftIcon" size={14} />
              Back to failures
            </ButtonLink>
            <h1 className="cn-font-heading text-balance text-xl font-semibold tracking-tight sm:text-2xl">
              Failure detail
            </h1>
            <Badge
              variant={badgeVariant(failureStatusBadgeVariant(detail.status))}
            >
              {failureStatusLabel(detail.status)}
            </Badge>
          </div>
          <p className="text-muted-foreground break-all font-mono text-xs">
            {detail.id}
          </p>
        </div>

        {detail.errorMessage !== null ? (
          <Callout variant="error" title="Error message">
            <p className="text-pretty text-sm break-words whitespace-pre-wrap">
              {detail.errorMessage}
            </p>
          </Callout>
        ) : null}

        <Separator />
        {meta}
        {actions}
      </CardContent>
    </Card>
  );
}
