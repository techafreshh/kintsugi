"use client";

import type React from "react";
import List10 from "@/components/techa/app-ui/list/List10";
import { formatTimestamp } from "@/features/failures/format";
import { failureDetailPath } from "@/features/failures/list/paths";
import { approvalsPath } from "./paths";
import type { FailureDetail } from "./types";

/**
 * Recurrence card (Teacha `List10` incident panel): links the current failure
 * to earlier same-fingerprint failures and surfaces the advisory rollback
 * proposal for approval.
 */
export function RecurrenceCard({
  detail,
}: {
  detail: FailureDetail;
}): React.ReactElement {
  const recurrence = detail.recurrence ?? null;
  const proposal = recurrence?.rollbackProposal ?? null;
  const priorId = recurrence?.priorFailureId ?? null;
  const originalId = recurrence?.originalFailureId ?? priorId;
  const hasRecurrence =
    recurrence !== null &&
    (priorId !== null ||
      proposal !== null ||
      recurrence.rollbackProposed ||
      recurrence.linkedFailureIds.length > 0);
  const fingerprint = recurrence?.fingerprint ?? proposal?.fingerprint ?? null;
  const targetPatchId = proposal?.patchId ?? recurrence?.rollbackPatchId ?? null;
  const proposedAt = proposal?.proposedAt ?? recurrence?.rollbackProposedAt ?? null;
  const priorStatus =
    recurrence?.priorFailure?.status ?? proposal?.priorFailureStatus ?? null;
  const patchStatus =
    recurrence?.priorFailure?.patchStatus ?? proposal?.priorPatchStatus ?? null;

  return (
    <List10
      view={{
        hasRecurrence,
        priorId,
        priorHref: priorId !== null ? failureDetailPath(priorId) : null,
        priorStatus,
        originalId,
        originalHref: originalId !== null ? failureDetailPath(originalId) : null,
        fingerprint,
        linkedCount: recurrence?.linkedFailureIds.length ?? 0,
        proposalStatus:
          proposal?.status ?? (recurrence?.rollbackProposed ? "proposed" : null),
        rollbackProposed: recurrence?.rollbackProposed === true,
        targetPatchId,
        patchStatus,
        proposedText: formatTimestamp(proposedAt),
        proposedAt: proposedAt ?? undefined,
        proposal:
          proposal === null
            ? null
            : {
                action: proposal.action,
                requiresApproval: proposal.requiresApproval,
                message:
                  proposal.message ??
                  "A recurring failure matched a prior repair; rolling back the prior patch requires human approval.",
                rollbackEndpoint: proposal.rollbackEndpoint,
                approvalsHref:
                  targetPatchId !== null ? approvalsPath(targetPatchId) : null,
              },
      }}
    />
  );
}
