"use client";

/**
 * monitoring-3 — adapted for Kintsugi (source: @techa/app-ui Monitoring3).
 * Techa incident header card: back action, heading, status badge, id line,
 * error banner, metadata grid, and action row.
 */
import Link from "next/link";
import type React from "react";
import { TBadge, TCard, buttonClass } from "@/components/techa/kit";

export default function Monitoring3({
  title,
  status,
  id,
  backHref,
  backLabel,
  errorMessage,
  meta,
  actions,
}: {
  title: string;
  status: React.ReactNode;
  id: string;
  backHref: string;
  backLabel: string;
  errorMessage: string | null;
  meta: React.ReactNode;
  actions?: React.ReactNode;
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link href={backHref} className={buttonClass("ghost", "sm")}>
              {backLabel}
            </Link>
            <h1 className="text-balance text-[20px]/[26px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
              {title}
            </h1>
            {status}
          </div>
          <p className="break-all font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            {id}
          </p>
        </div>

        {errorMessage !== null ? (
          <div className="min-w-0 rounded-[var(--rb-r-sm,6px)] border border-destructive/32 bg-destructive/8 px-3 py-2.5 dark:bg-destructive/12">
            <p className="text-[12px]/[16px] font-[450] text-destructive-foreground">
              Error message
            </p>
            <p className="mt-1 text-pretty text-[13px]/[18px] whitespace-pre-wrap break-words text-neutral-900 dark:text-neutral-100">
              {errorMessage}
            </p>
          </div>
        ) : null}

        {meta}

        {actions !== undefined ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-neutral-900/8 pt-4 dark:border-neutral-100/8">
            {actions}
          </div>
        ) : null}
      </div>
    </TCard>
  );
}
