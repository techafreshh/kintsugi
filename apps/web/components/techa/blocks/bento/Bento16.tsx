"use client";

/**
 * bento-16 — adapted for Kintsugi (source: @techa/blocks Bento16).
 * Techa bento grid reused for the docs architecture overview stages.
 */
import type React from "react";
import { TBadge } from "@/components/techa/kit";

export interface Bento16Stage {
  key: string;
  stage: string;
  title: string;
  description: string;
}

export default function Bento16({
  stages,
}: {
  stages: readonly Bento16Stage[];
}): React.ReactElement {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      {stages.map((stage) => (
        <article
          key={stage.key}
          className="flex min-w-0 flex-col gap-1.5 rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-white p-4 text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <TBadge variant="outline" className="font-mono">
              {stage.stage}
            </TBadge>
          </div>
          <h3 className="font-serif text-[16px]/[20px] font-[450] tracking-[-0.01em] text-neutral-900 dark:text-neutral-100">
            {stage.title}
          </h3>
          <p className="font-serif text-[13px]/[21px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
            {stage.description}
          </p>
        </article>
      ))}
    </div>
  );
}
