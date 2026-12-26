"use client";

/**
 * empty-state-4 — adapted for Kintsugi (source: @techa/app-ui EmptyState4).
 * Techa error surface ("We could not load your orders"), reused for failed
 * screen loads with a plain-language reason and a retry action.
 */
import type React from "react";

export default function EmptyState4({
  title,
  description,
  action,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
}): React.ReactElement {
  return (
    <div
      role="alert"
      className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-lg,10px)] border border-destructive/40 bg-destructive/8 px-4 py-4 text-neutral-900 dark:bg-destructive/12 dark:text-neutral-100"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-destructive/15 text-[12px]/[16px] font-semibold text-destructive-foreground"
        >
          !
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px]/[18px] font-[450] text-destructive-foreground">
            {title}
          </p>
          {description !== undefined ? (
            <div className="mt-1 text-pretty text-[13px]/[18px] text-neutral-900/80 dark:text-neutral-100/80">
              {description}
            </div>
          ) : null}
        </div>
      </div>
      {action !== undefined ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">{action}</div>
      ) : null}
    </div>
  );
}
