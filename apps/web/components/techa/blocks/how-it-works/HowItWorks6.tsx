"use client";

/**
 * how-it-works-6 — adapted for Kintsugi (source: @techa/blocks HowItWorks6).
 * Techa step line/timeline reused for the public repair loop and quickstart.
 */
import type React from "react";

export interface HowItWorks6Step {
  key: string;
  label?: string;
  title: string;
  description: string;
  extra?: React.ReactNode;
}

export default function HowItWorks6({
  id,
  headingId,
  heading,
  description,
  steps,
  headingLevel = "h2",
}: {
  id?: string;
  headingId?: string;
  heading?: string;
  description?: string;
  steps: readonly HowItWorks6Step[];
  headingLevel?: "h2" | "h3";
}): React.ReactElement {
  const Heading = headingLevel;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="flex min-w-0 scroll-mt-6 flex-col gap-4"
    >
      {heading !== undefined ? (
        <header className="flex min-w-0 flex-col gap-1.5">
          <Heading
            id={headingId}
            className="text-balance text-[20px]/[26px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100"
          >
            {heading}
          </Heading>
          {description !== undefined ? (
            <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
              {description}
            </p>
          ) : null}
        </header>
      ) : null}
      <ol className="relative grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {steps.map((step, index) => (
          <li
            key={step.key}
            className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-white p-4 text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-neutral-900 px-1.5 font-mono text-[11px]/[16px] font-[450] whitespace-nowrap tabular-nums text-neutral-50 dark:bg-neutral-100 dark:text-neutral-900">
                {step.label ?? String(index + 1).padStart(2, "0")}
              </span>
              <h3 className="min-w-0 text-[15px]/[20px] font-[450] tracking-[-0.01em] text-neutral-900 dark:text-neutral-100">
                {step.title}
              </h3>
            </div>
            <p className="text-[13px]/[19px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
              {step.description}
            </p>
            {step.extra}
          </li>
        ))}
      </ol>
    </section>
  );
}
