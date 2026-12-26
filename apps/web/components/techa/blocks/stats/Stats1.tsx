"use client";

/**
 * stats-1 — adapted for Kintsugi (source: @techa/blocks Stats1).
 * Techa stats band reused for the WorkflowBench metric KPI grid.
 */
import type React from "react";

export interface Stats1Metric {
  name: string;
  label: string;
  value: string;
  detail: string;
}

export default function Stats1({
  metrics,
}: {
  metrics: readonly Stats1Metric[];
}): React.ReactElement {
  return (
    <section
      aria-label="WorkflowBench metrics"
      className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4"
    >
      {metrics.map((metric) => (
        <div
          key={metric.name}
          className="flex min-w-0 flex-col gap-1.5 rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-white p-4 text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100"
        >
          <h2 className="text-[12px]/[16px] font-normal tracking-wide text-neutral-900/66 uppercase dark:text-neutral-100/66">
            {metric.label}
          </h2>
          <p className="font-mono text-[24px]/[28px] font-[450] break-words tabular-nums text-neutral-900 dark:text-neutral-100">
            {metric.value}
          </p>
          <p className="text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
            <code
              translate="no"
              className="font-mono text-neutral-900 dark:text-neutral-100"
            >
              {metric.name}
            </code>{" "}
            · {metric.detail}
          </p>
        </div>
      ))}
    </section>
  );
}
