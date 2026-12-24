"use client";

import Link from "next/link";
import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { formatTimestamp } from "@/features/failures/format";
import { failureDetailPath } from "@/features/failures/list/paths";
import { cn } from "@/lib/utils";
import { ApprovalDiffSummary } from "./approval-diff-summary";
import { ApprovalReview } from "./approval-review";
import {
  approvalActionCopy,
  approvalActionDisabledReason,
  approvalFeedbackTitle,
  availableActionsForStatus,
} from "./actions";
import {
  approvalReplaySummary,
  patchStatusBadgeVariant,
  patchStatusLabel,
  riskBadgeVariant,
  riskLabel,
} from "./format";
import type {
  ApprovalAction,
  ApprovalQueueItem,
  ApprovalRowFeedback,
} from "./types";

export interface ApprovalRowProps {
  item: ApprovalQueueItem;
  /** Action in flight for this row; null when another row or none is pending. */
  pendingAction: ApprovalAction | null;
  /** Disables every row action while any mutation is in flight. */
  anyPending: boolean;
  /** Session role; non-owners have every mutation disabled with a reason. */
  role: string | null;
  feedback: ApprovalRowFeedback | null;
  /** Highlights the row targeted by the `?patch=` deep link. */
  selected?: boolean;
  onRequestAction: (item: ApprovalQueueItem, action: ApprovalAction) => void;
}

function MetaItem({
  label,
  value,
}: {
  label: string;
  value: string | null;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono tabular-nums">
        <time dateTime={value ?? undefined}>{formatTimestamp(value)}</time>
      </dd>
    </div>
  );
}

/** One approval queue Card with badges, failure link, diff summary, and actions. */
export function ApprovalRow({
  item,
  pendingAction,
  anyPending,
  role,
  feedback,
  selected = false,
  onRequestAction,
}: ApprovalRowProps): React.ReactElement {
  const actions = availableActionsForStatus(item.status).map((action) => ({
    action,
    copy: approvalActionCopy(action),
    disabledReason: approvalActionDisabledReason(item, action, role),
  }));
  const disabledReasons = Array.from(
    new Set(
      actions
        .map((entry) => entry.disabledReason)
        .filter((reason): reason is string => reason !== null),
    ),
  );
  const replay = approvalReplaySummary(item);

  return (
    <Card
      className={cn("min-w-0", selected && "border-primary/60 bg-accent/20")}
      data-state={selected ? "selected" : undefined}
      aria-busy={pendingAction !== null ? true : undefined}
    >
      <CardHeader className="gap-2 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge
            variant={patchStatusBadgeVariant(item.status)}
            size="sm"
            className="font-mono"
          >
            {patchStatusLabel(item.status)}
          </Badge>
          <span className="text-xs text-muted-foreground">Risk</span>
          <Badge
            variant={riskBadgeVariant(item.riskLevel)}
            size="sm"
            className="font-mono"
          >
            {riskLabel(item.riskLevel)}
          </Badge>
          <Badge
            variant={replay.variant}
            size="sm"
            className="font-mono"
          >
            {replay.label}
          </Badge>
        </div>
        <CardTitle
          render={<h2 />}
          className="break-all font-mono text-sm font-medium"
        >
          {item.id}
        </CardTitle>
        <CardDescription className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span>Failure</span>
          {item.failureId !== null ? (
            <Link
              href={failureDetailPath(item.failureId)}
              title={item.failureId}
              className="min-w-0 break-all rounded-sm font-mono text-xs text-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
            >
              {item.failureId}
            </Link>
          ) : (
            <span className="font-mono text-muted-foreground">—</span>
          )}
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-3 pt-4">
        <dl className="flex min-w-0 flex-wrap gap-x-5 gap-y-2 text-xs">
          <MetaItem label="Created" value={item.createdAt} />
          {item.publishedAt !== null ? (
            <MetaItem label="Published" value={item.publishedAt} />
          ) : null}
          {item.rolledBackAt !== null ? (
            <MetaItem label="Rolled back" value={item.rolledBackAt} />
          ) : null}
        </dl>
        {feedback !== null ? (
          <Alert variant="error" className="min-w-0">
            <AlertTitle>
              {approvalFeedbackTitle(feedback.action, feedback.kind)}
            </AlertTitle>
            <AlertDescription>
              <p className="break-words text-pretty">{feedback.message}</p>
            </AlertDescription>
          </Alert>
        ) : null}
        <ApprovalDiffSummary item={item} />
        <ApprovalReview item={item} />
      </CardPanel>
      <CardFooter className="min-w-0 border-t border-border">
        {actions.length > 0 ? (
          <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {actions.map(({ action, copy, disabledReason }) => (
              <Button
                key={action}
                variant={copy.rowVariant}
                size="sm"
                className="w-full sm:w-auto"
                disabled={anyPending || disabledReason !== null}
                title={disabledReason ?? undefined}
                onClick={() => onRequestAction(item, action)}
              >
                {copy.label}
              </Button>
            ))}
            {disabledReasons.length > 0 ? (
              <div
                data-slot="approval-action-reason"
                className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground"
              >
                {disabledReasons.map((reason) => (
                  <p key={reason} className="text-pretty">
                    {reason}
                  </p>
                ))}
              </div>
            ) : null}
            {pendingAction !== null ? (
              <span
                aria-live="polite"
                className="text-xs text-muted-foreground"
              >
                {approvalActionCopy(pendingAction).pendingLabel}
              </span>
            ) : null}
          </div>
        ) : (
          <p className="text-pretty text-xs text-muted-foreground">
            No further approval actions are available.
          </p>
        )}
      </CardFooter>
    </Card>
  );
}
