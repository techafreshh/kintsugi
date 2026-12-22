"use client";

import Link from "next/link";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { formatTimestamp } from "@/features/failures/format";
import { failureDetailPath } from "@/features/failures/list/paths";
import { SectionEmptyState } from "./detail-states";
import { approvalsPath } from "./paths";
import type { FailureDetail } from "./types";

function RecurrenceMeta({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-foreground">{children}</dd>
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
  const fingerprint =
    recurrence?.fingerprint ?? proposal?.fingerprint ?? null;
  const targetPatchId = proposal?.patchId ?? recurrence?.rollbackPatchId ?? null;
  const proposedAt =
    proposal?.proposedAt ?? recurrence?.rollbackProposedAt ?? null;
  const priorStatus =
    recurrence?.priorFailure?.status ?? proposal?.priorFailureStatus ?? null;
  const patchStatus =
    recurrence?.priorFailure?.patchStatus ?? proposal?.priorPatchStatus ?? null;

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Recurrence
          </CardTitle>
          {hasRecurrence ? (
            <Badge variant="warning" size="sm">
              Recurring failure
            </Badge>
          ) : (
            <Badge variant="secondary" size="sm">
              No recurrence
            </Badge>
          )}
          {recurrence?.rollbackProposed === true ? (
            <Badge variant="warning" size="sm">
              Rollback proposed
            </Badge>
          ) : null}
        </div>
        <CardDescription className="text-pretty">
          Earlier failures with the same deterministic fingerprint and any
          advisory rollback proposal for the prior repair.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-4 p-0">
        {!hasRecurrence ? (
          <SectionEmptyState message="No earlier failure with this fingerprint has been linked yet." />
        ) : (
          <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
            <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <RecurrenceMeta label="Prior failure">
                {priorId !== null ? (
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <Link
                      href={failureDetailPath(priorId)}
                      className="break-all font-mono text-xs text-foreground underline underline-offset-4"
                    >
                      {priorId}
                    </Link>
                    {priorStatus !== null ? (
                      <Badge variant="secondary" size="sm">
                        {priorStatus}
                      </Badge>
                    ) : null}
                  </span>
                ) : (
                  <span className="font-mono text-xs">—</span>
                )}
              </RecurrenceMeta>
              <RecurrenceMeta label="Original failure">
                {originalId !== null ? (
                  <Link
                    href={failureDetailPath(originalId)}
                    className="break-all font-mono text-xs text-foreground underline underline-offset-4"
                  >
                    {originalId}
                  </Link>
                ) : (
                  <span className="font-mono text-xs">—</span>
                )}
              </RecurrenceMeta>
              <RecurrenceMeta label="Fingerprint">
                <span className="break-all font-mono text-xs">
                  {fingerprint ?? "—"}
                </span>
              </RecurrenceMeta>
              <RecurrenceMeta label="Linked failures">
                <span className="font-mono text-xs tabular-nums">
                  {recurrence?.linkedFailureIds.length ?? 0}
                </span>
              </RecurrenceMeta>
              <RecurrenceMeta label="Rollback proposal">
                <span className="font-mono text-xs">
                  {proposal?.status ?? (recurrence?.rollbackProposed ? "proposed" : "—")}
                </span>
              </RecurrenceMeta>
              <RecurrenceMeta label="Target patch">
                <span className="break-all font-mono text-xs">
                  {targetPatchId ?? "—"}
                </span>
              </RecurrenceMeta>
              <RecurrenceMeta label="Patch status">
                <span className="font-mono text-xs">
                  {patchStatus ?? "—"}
                </span>
              </RecurrenceMeta>
              <RecurrenceMeta label="Proposed">
                <time
                  dateTime={proposedAt ?? undefined}
                  className="font-mono text-xs tabular-nums"
                >
                  {formatTimestamp(proposedAt)}
                </time>
              </RecurrenceMeta>
            </dl>

            {proposal !== null ? (
              <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3 sm:p-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    Proposed action
                  </span>
                  <Badge variant="warning" size="sm">
                    {proposal.action}
                  </Badge>
                  {proposal.requiresApproval ? (
                    <Badge variant="outline" size="sm">
                      Requires approval
                    </Badge>
                  ) : null}
                </div>
                <p className="whitespace-pre-wrap break-words text-pretty text-sm text-foreground">
                  {proposal.message ??
                    "A recurring failure matched a prior repair; rolling back the prior patch requires human approval."}
                </p>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {targetPatchId !== null ? (
                    <Link
                      href={approvalsPath(targetPatchId)}
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                      })}
                    >
                      Review rollback in approvals
                    </Link>
                  ) : (
                    <span className="text-xs text-pretty text-muted-foreground">
                      No prior patch is available to roll back for this
                      fingerprint.
                    </span>
                  )}
                  {proposal.rollbackEndpoint !== null ? (
                    <span className="break-all font-mono text-xs text-muted-foreground">
                      {proposal.rollbackEndpoint}
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </CardPanel>
    </Card>
  );
}
