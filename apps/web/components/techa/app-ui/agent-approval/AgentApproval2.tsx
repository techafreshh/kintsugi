"use client";

/**
 * agent-approval-2 — adapted for Kintsugi (source: @techa/app-ui AgentApproval2).
 * Techa approval card: status/risk/replay badges, monospace patch heading,
 * failure link, diff/review slots, inline feedback, and action bar with
 * adjacent disabled reasons.
 */
import Link from "next/link";
import type React from "react";
import type { TBadgeVariant } from "@/components/techa/kit";
import { TAlert, TBadge, TCard, TButton } from "@/components/techa/kit";

export interface AgentApproval2Action {
  action: string;
  label: string;
  tone: "primary" | "outline" | "danger";
  disabled: boolean;
  reason: string | null;
  pendingLabel: string;
}

export default function AgentApproval2({
  statusLabel,
  statusTone,
  riskLabel,
  riskTone,
  replayLabel,
  replayTone,
  id,
  failureId,
  failureHref,
  createdText,
  publishedText,
  rolledBackText,
  feedback,
  pending,
  selected,
  diffSummary,
  review,
  actions,
  disabledReasons,
  pendingLabel,
  onRequestAction,
}: {
  statusLabel: string;
  statusTone: TBadgeVariant;
  riskLabel: string;
  riskTone: TBadgeVariant;
  replayLabel: string;
  replayTone: TBadgeVariant;
  id: string;
  failureId: string | null;
  failureHref: string | null;
  createdText: string;
  publishedText: string | null;
  rolledBackText: string | null;
  feedback: { title: string; message: string } | null;
  pending: boolean;
  selected: boolean;
  diffSummary: React.ReactNode;
  review: React.ReactNode;
  actions: readonly AgentApproval2Action[];
  disabledReasons: readonly string[];
  pendingLabel: string | null;
  onRequestAction: (action: string) => void;
}): React.ReactElement {
  return (
    <TCard
      data-state={selected ? "selected" : undefined}
      aria-busy={pending || undefined}
      className={
        selected
          ? "border-[var(--rb-accent,var(--primary))]/60 bg-neutral-900/3 dark:bg-neutral-100/3"
          : undefined
      }
    >
      <div className="flex min-w-0 flex-col gap-2 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <TBadge variant={statusTone} className="font-mono">
            {statusLabel}
          </TBadge>
          <span className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            Risk
          </span>
          <TBadge variant={riskTone} className="font-mono">
            {riskLabel}
          </TBadge>
          <TBadge variant={replayTone} className="font-mono">
            {replayLabel}
          </TBadge>
        </div>
        <h2 className="text-[14px]/[18px] font-[450] break-all font-mono text-neutral-900 dark:text-neutral-100">
          {id}
        </h2>
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
          <span>Failure</span>
          {failureId !== null ? (
            failureHref !== null ? (
              <Link
                href={failureHref}
                title={failureId}
                className="min-w-0 rounded-[var(--rb-r-sm,6px)] font-mono text-[12px]/[16px] break-all text-neutral-900 underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:text-neutral-100"
              >
                {failureId}
              </Link>
            ) : (
              <span className="font-mono text-[12px]/[16px] break-all text-neutral-900 dark:text-neutral-100">
                {failureId}
              </span>
            )
          ) : (
            <span className="font-mono text-neutral-900/66 dark:text-neutral-100/66">
              —
            </span>
          )}
        </p>
      </div>

      <div className="flex min-w-0 flex-col gap-3 px-4 py-3.5">
        <dl className="flex min-w-0 flex-wrap gap-x-5 gap-y-2 text-[12px]/[16px]">
          <div className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-neutral-900/66 dark:text-neutral-100/66">
              Created
            </dt>
            <dd className="font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
              <time>{createdText}</time>
            </dd>
          </div>
          {publishedText !== null ? (
            <div className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-neutral-900/66 dark:text-neutral-100/66">
                Published
              </dt>
              <dd className="font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                <time>{publishedText}</time>
              </dd>
            </div>
          ) : null}
          {rolledBackText !== null ? (
            <div className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-neutral-900/66 dark:text-neutral-100/66">
                Rolled back
              </dt>
              <dd className="font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                <time>{rolledBackText}</time>
              </dd>
            </div>
          ) : null}
        </dl>

        {feedback !== null ? (
          <TAlert variant="error" title={feedback.title}>
            <p className="text-pretty break-words">{feedback.message}</p>
          </TAlert>
        ) : null}

        {diffSummary}
        {review}
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-neutral-900/8 px-4 py-3 dark:border-neutral-100/8">
        {actions.length > 0 ? (
          <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {actions.map((action) => (
              <TButton
                key={action.action}
                variant={
                  action.tone === "danger"
                    ? "outline"
                    : action.tone
                }
                size="sm"
                className={
                  action.tone === "danger"
                    ? "w-full !text-destructive-foreground sm:w-auto"
                    : "w-full sm:w-auto"
                }
                disabled={pending || action.disabled}
                title={action.reason ?? undefined}
                onClick={() => onRequestAction(action.action)}
              >
                {action.label}
              </TButton>
            ))}
            {disabledReasons.length > 0 ? (
              <div
                data-slot="approval-action-reason"
                className="flex min-w-0 flex-col gap-1 text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
              >
                {disabledReasons.map((reason) => (
                  <p key={reason} className="text-pretty">
                    {reason}
                  </p>
                ))}
              </div>
            ) : null}
            {pendingLabel !== null ? (
              <span
                aria-live="polite"
                className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
              >
                {pendingLabel}
              </span>
            ) : null}
          </div>
        ) : (
          <p className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            No further approval actions are available.
          </p>
        )}
      </div>
    </TCard>
  );
}
