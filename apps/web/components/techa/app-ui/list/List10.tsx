"use client";

/**
 * list-10 — adapted for Kintsugi (source: @techa/app-ui List10).
 * Techa incident-runbook panel reused for recurrence: prior/original links,
 * fingerprint and proposal metadata, and the advisory rollback panel.
 */
import Link from "next/link";
import type React from "react";
import { TBadge, TCard, buttonClass } from "@/components/techa/kit";

export interface List10Recurrence {
  hasRecurrence: boolean;
  priorId: string | null;
  priorHref: string | null;
  priorStatus: string | null;
  originalId: string | null;
  originalHref: string | null;
  fingerprint: string | null;
  linkedCount: number;
  proposalStatus: string | null;
  rollbackProposed: boolean;
  targetPatchId: string | null;
  patchStatus: string | null;
  proposedText: string;
  proposedAt?: string;
  proposal: {
    action: string;
    requiresApproval: boolean;
    message: string;
    rollbackEndpoint: string | null;
    approvalsHref: string | null;
  } | null;
}

function Meta({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
        {label}
      </dt>
      <dd className="min-w-0 text-[13px]/[18px] break-words text-neutral-900 dark:text-neutral-100">
        {children}
      </dd>
    </div>
  );
}

export default function List10({ view }: { view: List10Recurrence }): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Recurrence
          </h2>
          {view.hasRecurrence ? (
            <TBadge variant="warning">Recurring failure</TBadge>
          ) : (
            <TBadge variant="secondary">No recurrence</TBadge>
          )}
          {view.rollbackProposed ? (
            <TBadge variant="warning">Rollback proposed</TBadge>
          ) : null}
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Earlier failures with the same deterministic fingerprint and any
          advisory rollback proposal for the prior repair.
        </p>
      </div>
      {!view.hasRecurrence ? (
        <div className="flex flex-col items-start gap-1.5 px-4 py-4">
          <TBadge variant="secondary">Empty</TBadge>
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            No earlier failure with this fingerprint has been linked yet.
          </p>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
          <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Meta label="Prior failure">
              {view.priorId !== null && view.priorHref !== null ? (
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link
                    href={view.priorHref}
                    className="font-mono text-[12px]/[16px] break-all text-neutral-900 underline underline-offset-4 dark:text-neutral-100"
                  >
                    {view.priorId}
                  </Link>
                  {view.priorStatus !== null ? (
                    <TBadge variant="secondary">{view.priorStatus}</TBadge>
                  ) : null}
                </span>
              ) : (
                <span className="font-mono text-[12px]/[16px]">—</span>
              )}
            </Meta>
            <Meta label="Original failure">
              {view.originalId !== null && view.originalHref !== null ? (
                <Link
                  href={view.originalHref}
                  className="font-mono text-[12px]/[16px] break-all text-neutral-900 underline underline-offset-4 dark:text-neutral-100"
                >
                  {view.originalId}
                </Link>
              ) : (
                <span className="font-mono text-[12px]/[16px]">—</span>
              )}
            </Meta>
            <Meta label="Fingerprint">
              <span className="font-mono text-[12px]/[16px] break-all">
                {view.fingerprint ?? "—"}
              </span>
            </Meta>
            <Meta label="Linked failures">
              <span className="font-mono text-[12px]/[16px] tabular-nums">
                {view.linkedCount}
              </span>
            </Meta>
            <Meta label="Rollback proposal">
              <span className="font-mono text-[12px]/[16px]">
                {view.proposalStatus ??
                  (view.rollbackProposed ? "proposed" : "—")}
              </span>
            </Meta>
            <Meta label="Target patch">
              <span className="font-mono text-[12px]/[16px] break-all">
                {view.targetPatchId ?? "—"}
              </span>
            </Meta>
            <Meta label="Patch status">
              <span className="font-mono text-[12px]/[16px]">
                {view.patchStatus ?? "—"}
              </span>
            </Meta>
            <Meta label="Proposed">
              <time
                dateTime={view.proposedAt}
                className="font-mono text-[12px]/[16px] tabular-nums"
              >
                {view.proposedText}
              </time>
            </Meta>
          </dl>

          {view.proposal !== null ? (
            <div className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/2 p-3 sm:p-4 dark:border-neutral-100/8 dark:bg-neutral-100/2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                  Proposed action
                </span>
                <TBadge variant="warning">{view.proposal.action}</TBadge>
                {view.proposal.requiresApproval ? (
                  <TBadge variant="outline">Requires approval</TBadge>
                ) : null}
              </div>
              <p className="text-pretty text-[13px]/[18px] break-words whitespace-pre-wrap text-neutral-900 dark:text-neutral-100">
                {view.proposal.message}
              </p>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {view.proposal.approvalsHref !== null ? (
                  <Link
                    href={view.proposal.approvalsHref}
                    className={buttonClass("outline", "sm")}
                  >
                    Review rollback in approvals
                  </Link>
                ) : (
                  <span className="text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
                    No prior patch is available to roll back for this
                    fingerprint.
                  </span>
                )}
                {view.proposal.rollbackEndpoint !== null ? (
                  <span className="font-mono text-[12px]/[16px] break-all text-neutral-900/66 dark:text-neutral-100/66">
                    {view.proposal.rollbackEndpoint}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </TCard>
  );
}
