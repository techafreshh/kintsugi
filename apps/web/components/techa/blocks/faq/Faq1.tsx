"use client";

/**
 * faq-1 — adapted for Kintsugi (source: @techa/blocks Faq1).
 * Techa FAQ accordion (native details/summary so content stays in the static
 * HTML even before interaction), reused for docs reference and metric definitions.
 */
import type React from "react";

export interface Faq1Item {
  key: string;
  question: string;
  answer: string;
  monoQuestion?: boolean;
}

export default function Faq1({
  title,
  description,
  items,
  headingLevel = "h3",
}: {
  title: string;
  description?: string;
  items: readonly Faq1Item[];
  headingLevel?: "h2" | "h3";
}): React.ReactElement {
  const Heading = headingLevel;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1.5">
        <Heading className="text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
          {title}
        </Heading>
        {description !== undefined ? (
          <p className="max-w-2xl text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            {description}
          </p>
        ) : null}
      </header>
      <div className="flex min-w-0 flex-col gap-2">
        {items.map((item, index) => (
          <details
            key={item.key}
            open={index === 0}
            className="group min-w-0 rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-white px-4 py-3 text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[14px]/[18px] font-[450] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))]">
              <span
                translate={item.monoQuestion === true ? "no" : undefined}
                className={
                  item.monoQuestion === true
                    ? "min-w-0 break-all font-mono text-[13px]/[18px]"
                    : "min-w-0 break-words"
                }
              >
                {item.question}
              </span>
              <span
                aria-hidden="true"
                className="shrink-0 text-neutral-900/66 transition-transform duration-[120ms] group-open:rotate-90 dark:text-neutral-100/66"
              >
                ›
              </span>
            </summary>
            <p className="mt-2 text-pretty text-[13px]/[19px] text-neutral-900/80 dark:text-neutral-100/80">
              {item.answer}
            </p>
          </details>
        ))}
      </div>
    </div>
  );
}
