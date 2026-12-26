"use client";

/**
 * data-table-6 — adapted for Kintsugi (source: @techa/app-ui DataTable6).
 * Techa selectable shipment table reused for the public demo failure list:
 * real row buttons select the inline failure preview.
 */
import type React from "react";
import type { TBadgeVariant } from "@/components/techa/kit";
import { TBadge, TCard, TTable, TTd, TTh } from "@/components/techa/kit";

export interface DataTable6Row {
  id: string;
  title: string;
  statusLabel: string;
  statusTone: TBadgeVariant;
  workflowId: string;
  createdAt?: string;
  createdText: string;
}

export default function DataTable6({
  rows,
  selectedId,
  onSelect,
  countLabel,
  detailId,
}: {
  rows: readonly DataTable6Row[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  countLabel: string;
  detailId: string;
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Demo failures
          </h2>
          <TBadge variant="outline" className="font-mono">
            {countLabel}
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Select a failure to preview its timeline, diagnosis, patch, and replay
          report.
        </p>
      </div>
      <TTable aria-label="Demo failures">
        <thead>
          <tr>
            <TTh>Failure</TTh>
            <TTh>Status</TTh>
            <TTh className="hidden md:table-cell">Workflow</TTh>
            <TTh className="hidden lg:table-cell">Created</TTh>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const selected = row.id === selectedId;
            return (
              <tr
                key={row.id}
                data-state={selected ? "selected" : undefined}
                className="align-top"
              >
                <TTd className="whitespace-normal">
                  <button
                    type="button"
                    onClick={() => onSelect(row.id)}
                    aria-pressed={selected}
                    aria-controls={detailId}
                    className={`flex w-full max-w-full min-w-0 cursor-pointer flex-col gap-1 rounded-[var(--rb-r-sm,6px)] border px-3 py-2 text-left outline-none transition-colors duration-[120ms] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] ${
                      selected
                        ? "border-[var(--rb-accent,var(--primary))]/60 bg-neutral-900/9 dark:bg-neutral-100/9"
                        : "border-neutral-900/10 bg-transparent hover:bg-neutral-900/5 dark:border-neutral-100/14 dark:hover:bg-neutral-100/5"
                    }`}
                  >
                    <span className="text-[13px]/[18px] font-[450] break-words text-neutral-900 dark:text-neutral-100">
                      {row.title}
                    </span>
                    <span className="font-mono text-[12px]/[16px] break-all text-neutral-900/66 dark:text-neutral-100/66">
                      {row.id}
                    </span>
                  </button>
                </TTd>
                <TTd className="whitespace-normal">
                  <TBadge variant={row.statusTone} className="font-mono">
                    {row.statusLabel}
                  </TBadge>
                </TTd>
                <TTd className="hidden whitespace-normal md:table-cell">
                  <span
                    className="block max-w-[12rem] font-mono text-[12px]/[16px] break-all text-neutral-900/66 dark:text-neutral-100/66"
                    title={row.workflowId}
                  >
                    {row.workflowId}
                  </span>
                </TTd>
                <TTd className="hidden whitespace-normal lg:table-cell">
                  <time
                    dateTime={row.createdAt}
                    className="block max-w-[12rem] font-mono text-[12px]/[16px] tabular-nums text-neutral-900/66 dark:text-neutral-100/66"
                  >
                    {row.createdText}
                  </time>
                </TTd>
              </tr>
            );
          })}
        </tbody>
      </TTable>
    </TCard>
  );
}
