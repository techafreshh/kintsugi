"use client";

/**
 * banner-1 — adapted for Kintsugi (source: @techa/blocks Banner1).
 * Techa announcement banner reused for the unconditional public demo notice.
 */
import type React from "react";

export default function Banner1({
  title,
  description,
}: {
  title: string;
  description: string;
}): React.ReactElement {
  return (
    <section
      aria-label={title}
      className="relative w-full overflow-hidden rounded-[var(--rb-r-lg,10px)] border border-info/40 bg-info/8 px-4 py-3 text-neutral-900 dark:bg-info/12 dark:text-neutral-100"
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-[14px]/[18px] font-[450] text-info-foreground">
          {title}
        </p>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/80 dark:text-neutral-100/80">
          {description}
        </p>
      </div>
    </section>
  );
}
