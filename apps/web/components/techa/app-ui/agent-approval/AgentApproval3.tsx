"use client";

/**
 * agent-approval-3 — adapted for Kintsugi (source: @techa/app-ui AgentApproval3).
 * Techa approvals screen header + queue section shell.
 */
import Link from "next/link";
import type React from "react";
import { TBadge, buttonClass } from "@/components/techa/kit";

export default function AgentApproval3({
  backHref,
  backLabel,
  countLabel,
  description,
  notices,
  queueLabel,
  children,
}: {
  backHref: string;
  backLabel: string;
  countLabel?: string | null;
  description: string;
  notices?: React.ReactNode;
  queueLabel?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Link href={backHref} className={buttonClass("ghost", "sm")}>
            {backLabel}
          </Link>
          <h1 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]">
            Approvals
          </h1>
          {countLabel !== undefined && countLabel !== null ? (
            <TBadge variant="outline" className="font-mono">
              {countLabel}
            </TBadge>
          ) : null}
        </div>
        <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
          {description}
        </p>
      </header>
      {notices}
      {queueLabel !== undefined ? (
        <section aria-label={queueLabel} className="flex min-w-0 flex-col gap-3">
          {children}
        </section>
      ) : (
        children
      )}
    </div>
  );
}
