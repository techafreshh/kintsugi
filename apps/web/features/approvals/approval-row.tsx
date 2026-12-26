"use client";

import type React from "react";
import AgentApproval2 from "@/components/techa/app-ui/agent-approval/AgentApproval2";
import { toTBadgeVariant } from "@/components/techa/kit";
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
  riskBadgeVariant,
  riskLabel,
  statusBadgeVariant,
  statusLabel,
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
 * One approval queue card (Teacha `AgentApproval2`): badges, failure link,
 * diff summary, full review, and actions with adjacent disabled reasons.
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
    const tone: "primary" | "outline" | "danger" =
      copy.rowVariant === "default"
        ? "primary"
        : copy.rowVariant === "outline"
          ? "outline"
          : "danger";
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

  return (
    <AgentApproval2
      statusLabel={statusLabel(item.status)}
      statusTone={toTBadgeVariant(statusBadgeVariant(item.status))}
      riskLabel={riskLabel(item.riskLevel)}
      riskTone={toTBadgeVariant(riskBadgeVariant(item.riskLevel))}
      replayLabel={replay.label}
      replayTone={toTBadgeVariant(replay.variant)}
      id={item.id}
      failureId={item.failureId}
      failureHref={
        item.failureId !== null ? failureDetailPath(item.failureId) : null
      }
      createdText={formatTimestamp(item.createdAt)}
      publishedText={
        item.publishedAt !== null ? formatTimestamp(item.publishedAt) : null
      }
      rolledBackText={
        item.rolledBackAt !== null ? formatTimestamp(item.rolledBackAt) : null
      }
      feedback={
        feedback === null
          ? null
          : {
              title: approvalFeedbackTitle(feedback.action, feedback.kind),
              message: feedback.message,
            }
      }
      pending={pendingAction !== null}
      selected={selected}
      diffSummary={<ApprovalDiffSummary item={item} />}
      review={<ApprovalReview item={item} />}
      actions={actions}
      disabledReasons={disabledReasons}
      pendingLabel={
        pendingAction !== null
          ? approvalActionCopy(pendingAction).pendingLabel
          : null
      }
      onRequestAction={(action) =>
        onRequestAction(item, action as ApprovalAction)
      }
    />
  );
}
