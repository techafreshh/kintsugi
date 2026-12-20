import Link from "next/link";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { emptyValue, formatTimestamp } from "@/features/failures/format";
import {
  normalizeStatusKey,
  statusBadgeVariant,
  statusLabel,
} from "@/features/failures/list/status";
import { DetailMetaItem } from "./detail-meta";
import { formatDuration } from "./format";
import { approvalsPath, FAILURES_BACK_PATH } from "./paths";
import type { FailureDetail } from "./types";

/** Failure header: identity, status, metadata grid, and approvals action. */
export function FailureDetailHeader({
  detail,
}: {
  detail: FailureDetail;
}): React.ReactElement {
  const awaitingApproval =
    normalizeStatusKey(detail.status) === "awaiting_approval";
  const latestPatch =
    detail.patches.length > 0 ? detail.patches[detail.patches.length - 1] : null;
  const approvalsHref = approvalsPath(latestPatch?.id ?? null);

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Link
            href={FAILURES_BACK_PATH}
            className={buttonVariants({ variant: "ghost", size: "xs" })}
          >
            Back to failures
          </Link>
          <CardTitle render={<h1 />} className="text-balance text-xl">
            Failure detail
          </CardTitle>
          <Badge variant={statusBadgeVariant(detail.status)} size="sm">
            {statusLabel(detail.status)}
          </Badge>
        </div>
        <CardDescription className="break-all font-mono text-xs">
          {detail.id}
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-4 pt-0">
        {detail.errorMessage !== null ? (
          <div className="min-w-0 rounded-lg border border-destructive/32 bg-destructive/4 px-3 py-2.5">
            <p className="text-xs font-medium text-muted-foreground">
              Error message
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words text-pretty text-sm text-destructive-foreground">
              {detail.errorMessage}
            </p>
          </div>
        ) : null}

        <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <DetailMetaItem label="Instance">
            <span className="break-all font-mono text-xs">
              {emptyValue(detail.instanceId)}
            </span>
          </DetailMetaItem>
          <DetailMetaItem label="Workflow">
            <span className="break-all font-mono text-xs">
              {emptyValue(detail.workflowId)}
            </span>
          </DetailMetaItem>
          <DetailMetaItem label="Execution">
            <span className="break-all font-mono text-xs">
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
              <span className="mt-1 block break-all font-mono text-xs text-muted-foreground">
                {detail.verifiedExecutionId}
              </span>
            ) : null}
          </DetailMetaItem>
        </dl>

        <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border pt-4">
          {awaitingApproval ? (
            <Link
              href={approvalsHref}
              className={buttonVariants({ variant: "default", size: "sm" })}
            >
              Review in approvals
            </Link>
          ) : (
            <>
              <Button size="sm" disabled>
                Review in approvals
              </Button>
              <span className="text-xs text-pretty text-muted-foreground">
                Action is available once the patch is awaiting approval.
              </span>
            </>
          )}
        </div>
      </CardPanel>
    </Card>
  );
}
