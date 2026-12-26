"use client";

/**
 * analytics-1 — adapted for Kintsugi (source: @techa/app-ui Analytics1).
 * Techa analytics KPI card grid reused for the weekly report summary region.
 */
import type React from "react";

export interface Analytics1Card {
  label: string;
  value: string;
  detail: string;
}

export default function Analytics1({
  cards,
}: {
  cards: readonly Analytics1Card[];
}): React.ReactElement {
  return (
    <section
      aria-label="Weekly report summary"
      className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      {cards.map((card) => (
        <div
          key={card.label}
          className="flex min-w-0 flex-col gap-1.5 rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-white px-4 py-3.5 text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100"
        >
          <h2 className="text-[12px]/[16px] font-normal tracking-wide text-neutral-900/66 uppercase dark:text-neutral-100/66">
            {card.label}
          </h2>
          <p className="font-mono text-[24px]/[28px] font-[450] break-words tabular-nums text-neutral-900 dark:text-neutral-100">
            {card.value}
          </p>
          <p className="text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
            {card.detail}
          </p>
        </div>
      ))}
    </section>
  );
}
