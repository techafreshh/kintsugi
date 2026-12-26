"use client";

/**
 * empty-state-1 — adapted for Kintsugi (source: @techa/app-ui EmptyState1).
 * Techa centered empty surface: muted glyph, title, description, optional action.
 */
import type React from "react";

export default function EmptyState1({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-h-[220px] min-w-0 flex-col items-center justify-center rounded-[var(--rb-r-lg,10px)] border border-dashed border-neutral-900/12 bg-white px-6 py-10 text-center text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100">
      <span
        aria-hidden="true"
        className="mb-3 inline-flex size-10 items-center justify-center rounded-[var(--rb-r-sm,6px)] border border-neutral-900/10 bg-neutral-900/5 text-[16px]/[20px] font-[450] dark:border-neutral-100/12 dark:bg-neutral-100/5"
      >
        ∅
      </span>
      <h2 className="text-[16px]/[20px] font-[450] tracking-[-0.015em]">
        {title}
      </h2>
      {description !== undefined ? (
        <p className="mt-1 max-w-[48ch] text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          {description}
        </p>
      ) : null}
      {action !== undefined ? (
        <div className="mt-4 flex min-w-0 flex-wrap items-center justify-center gap-2">
          {action}
        </div>
      ) : null}
    </div>
  );
}
