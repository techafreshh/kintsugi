"use client";

import Link from "next/link";
import type React from "react";
import {
  Badge,
  ButtonLink,
  Panel,
} from "@/components/techa/reui/kit";
import { formatTimestamp } from "@/features/failures/format";
import { failureDetailPath } from "@/features/failures/list/paths";
import { approvalsPath } from "./paths";
import type { FailureDetail } from "./types";

function Meta({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

/**
 * Recurrence card: links the current failure to earlier same-fingerprint
 * failures and surfaces the advisory rollback proposal for approval.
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
  const priorHref = priorId !== null ? failureDetailPath(priorId) : null;
  const originalHref =
    originalId !== null ? failureDetailPath(originalId) : null;

  return (
    <Panel
      title="Recurrence"
      description="Earlier failures with the same deterministic fingerprint and any advisory rollback proposal for the prior repair."
      badge={
        <>
          {hasRecurrence ? (
            <Badge variant="warning-light">Recurring failure</Badge>
          ) : (
            <Badge variant="secondary">No recurrence</Badge>
          )}
          {recurrence?.rollbackProposed === true ? (
            <Badge variant="warning-light">Rollback proposed</Badge>
          ) : null}
        </>
      }
    >
      {!hasRecurrence ? (
        <div className="flex flex-col items-start gap-1.5">
          <Badge variant="secondary">Empty</Badge>
          <p className="text-muted-foreground text-pretty text-sm">
            No earlier failure with this fingerprint has been linked yet.
          </p>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Meta label="Prior failure">
              {priorId !== null && priorHref !== null ? (
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link
                    href={priorHref}
                    className="min-w-0 font-mono text-xs break-all underline underline-offset-4"
                  >
                    {priorId}
                  </Link>
                  {priorStatus !== null ? (
                    <Badge variant="secondary">{priorStatus}</Badge>
                  ) : null}
                </span>
              ) : (
                <span className="font-mono text-xs">—</span>
              )}
            </Meta>
            <Meta label="Original failure">
              {originalId !== null && originalHref !== null ? (
                <Link
                  href={originalHref}
                  className="min-w-0 font-mono text-xs break-all underline underline-offset-4"
                >
                  {originalId}
                </Link>
              ) : (
                <span className="font-mono text-xs">—</span>
              )}
            </Meta>
            <Meta label="Fingerprint">
              <span className="font-mono text-xs break-all">
                {fingerprint ?? "—"}
              </span>
            </Meta>
            <Meta label="Linked failures">
              <span className="font-mono text-xs tabular-nums">
                {recurrence?.linkedFailureIds.length ?? 0}
              </span>
            </Meta>
            <Meta label="Rollback proposal">
              <span className="font-mono text-xs">
                {proposal?.status ??
                  (recurrence?.rollbackProposed ? "proposed" : "—")}
              </span>
            </Meta>
            <Meta label="Target patch">
              <span className="font-mono text-xs break-all">
                {targetPatchId ?? "—"}
              </span>
            </Meta>
            <Meta label="Patch status">
              <span className="font-mono text-xs">{patchStatus ?? "—"}</span>
            </Meta>
            <Meta label="Proposed">
              <time
                dateTime={proposedAt ?? undefined}
                className="font-mono text-xs tabular-nums"
              >
                {formatTimestamp(proposedAt)}
              </time>
            </Meta>
          </dl>

          {proposal !== null ? (
            <div className="bg-muted/30 border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3 sm:p-4">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-muted-foreground text-xs font-medium">
                  Proposed action
                </span>
                <Badge variant="warning-light">{proposal.action}</Badge>
                {proposal.requiresApproval ? (
                  <Badge variant="outline">Requires approval</Badge>
                ) : null}
              </div>
              <p className="text-pretty text-sm break-words whitespace-pre-wrap">
                {proposal.message ??
                  "A recurring failure matched a prior repair; rolling back the prior patch requires human approval."}
              </p>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {targetPatchId !== null ? (
                  <ButtonLink
                    href={approvalsPath(targetPatchId)}
                    variant="outline"
                    size="sm"
                  >
                    Review rollback in approvals
                  </ButtonLink>
                ) : (
                  <span className="text-muted-foreground text-pretty text-xs">
                    No prior patch is available to roll back for this
                    fingerprint.
                  </span>
                )}
                {proposal.rollbackEndpoint !== null ? (
                  <span className="text-muted-foreground font-mono text-xs break-all">
                    {proposal.rollbackEndpoint}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </Panel>
  );
}
