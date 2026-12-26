"use client";

import Link from "next/link";
import type React from "react";
import {
  Badge,
  Button,
  Callout,
  Card,
  CardContent,
  CardFooter,
  badgeVariant,
} from "@/components/techa/reui/kit";
import { formatTimestamp } from "@/features/failures/format";
import { failureDetailPath } from "@/features/failures/list/paths";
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

/**
 * One approval queue card (adapted from ReUI `AgentApproval2`): badges,
 * failure link, diff summary, full review, and actions with adjacent disabled
 * reasons.
 */
export function ApprovalRow({
  item,
  pendingAction,
  anyPending,
  role,
  feedback,
  selected = false,
  onRequestAction,
}: ApprovalRowProps): React.ReactElement {
  const actions = availableActionsForStatus(item.status).map((action) => {
    const copy = approvalActionCopy(action);
    const disabledReason = approvalActionDisabledReason(item, action, role);
    const tone: "default" | "outline" | "destructive" =
      copy.rowVariant === "default"
        ? "default"
        : copy.rowVariant === "outline"
          ? "outline"
          : "destructive";
    return {
      action,
      label: copy.label,
      tone,
      disabled: anyPending || disabledReason !== null,
      reason: disabledReason,
      pendingLabel: copy.pendingLabel,
    };
  });
  const disabledReasons = Array.from(
    new Set(
      actions
        .map((entry) => entry.reason)
        .filter((reason): reason is string => reason !== null),
    ),
  );
  const replay = approvalReplaySummary(item);
  const failureHref =
    item.failureId !== null ? failureDetailPath(item.failureId) : null;
  const pending = pendingAction !== null;
  const pendingCopy = pending ? approvalActionCopy(pendingAction) : null;

  return (
    <Card
      data-state={selected ? "selected" : undefined}
      aria-busy={pending || undefined}
      className={
        selected
          ? "border-primary/60 ring-primary/40 bg-muted/30 ring-1"
          : undefined
      }
    >
      <CardContent className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge
              variant={badgeVariant(patchStatusBadgeVariant(item.status))}
              className="font-mono"
            >
              {patchStatusLabel(item.status)}
            </Badge>
            <span className="text-muted-foreground text-xs">Risk</span>
            <Badge
              variant={badgeVariant(riskBadgeVariant(item.riskLevel))}
              className="font-mono"
            >
              {riskLabel(item.riskLevel)}
            </Badge>
            <Badge variant={badgeVariant(replay.variant)} className="font-mono">
              {replay.label}
            </Badge>
          </div>
          <h2 className="cn-font-heading min-w-0 font-mono text-sm font-medium break-all">
            {item.id}
          </h2>
          <p className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span>Failure</span>
            {item.failureId !== null ? (
              failureHref !== null ? (
                <Link
                  href={failureHref}
                  title={item.failureId}
                  className="min-w-0 font-mono text-xs break-all underline-offset-4 hover:underline"
                >
                  {item.failureId}
                </Link>
              ) : (
                <span className="font-mono">{item.failureId}</span>
              )
            ) : (
              <span className="font-mono">—</span>
            )}
          </p>
        </div>

        <dl className="flex min-w-0 flex-wrap gap-x-5 gap-y-2 text-xs">
          <div className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-muted-foreground">Created</dt>
            <dd className="font-mono tabular-nums">
              <time>{formatTimestamp(item.createdAt)}</time>
            </dd>
          </div>
          {item.publishedAt !== null ? (
            <div className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-muted-foreground">Published</dt>
              <dd className="font-mono tabular-nums">
                <time>{formatTimestamp(item.publishedAt)}</time>
              </dd>
            </div>
          ) : null}
          {item.rolledBackAt !== null ? (
            <div className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-muted-foreground">Rolled back</dt>
              <dd className="font-mono tabular-nums">
                <time>{formatTimestamp(item.rolledBackAt)}</time>
              </dd>
            </div>
          ) : null}
        </dl>

        {feedback !== null ? (
          <Callout
            variant="error"
            title={approvalFeedbackTitle(feedback.action, feedback.kind)}
          >
            <p className="text-pretty break-words">{feedback.message}</p>
          </Callout>
        ) : null}

        <ApprovalDiffSummary item={item} />
        <ApprovalReview item={item} />
      </CardContent>

      <CardFooter className="flex min-w-0 flex-wrap items-center gap-2 py-3">
        {actions.length > 0 ? (
          <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {actions.map((action) => (
              <Button
                key={action.action}
                variant={action.tone}
                size="sm"
                className="w-full sm:w-auto"
                disabled={pending || action.disabled}
                title={action.reason ?? undefined}
                onClick={() => onRequestAction(item, action.action)}
              >
                {action.label}
              </Button>
            ))}
            {disabledReasons.length > 0 ? (
              <div
                data-slot="approval-action-reason"
                className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs"
              >
                {disabledReasons.map((reason) => (
                  <p key={reason} className="text-pretty">
                    {reason}
                  </p>
                ))}
              </div>
            ) : null}
            {pendingCopy !== null ? (
              <span aria-live="polite" className="text-muted-foreground text-xs">
                {pendingCopy.pendingLabel}
              </span>
            ) : null}
          </div>
        ) : (
          <p className="text-muted-foreground text-pretty text-xs">
            No further approval actions are available.
          </p>
        )}
      </CardFooter>
    </Card>
  );
}
