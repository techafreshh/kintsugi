"use client";

/**
 * list-1 — adapted for Kintsugi (source: @techa/app-ui List1).
 * Techa performance-table panel reused for the weekly report tables.
 */
import type React from "react";
import { TBadge, TCard, TTable, TTd, TTh } from "@/components/techa/kit";

export interface List1Column {
  key: string;
  label: string;
  className?: string;
}

export interface List1Row {
  key: string;
  cells: React.ReactNode[];
}

export default function List1({
  title,
  description,
  badge,
  tableLabel,
  columns,
  rows,
  emptyText,
}: {
  title: string;
  description: string;
  badge: React.ReactNode;
  tableLabel: string;
  columns: readonly List1Column[];
  rows: readonly List1Row[];
  emptyText: string;
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            {title}
          </h2>
          <TBadge variant="outline" className="font-mono">
            {badge}
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          {description}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-5 text-[13px]/[18px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
          {emptyText}
        </p>
      ) : (
        <TTable aria-label={tableLabel}>
          <thead>
            <tr>
              {columns.map((column) => (
                <TTh key={column.key} className={column.className}>
                  {column.label}
                </TTh>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                {row.cells.map((cell, index) => (
                  <TTd
                    key={columns[index]?.key ?? index}
                    className={columns[index]?.className}
                  >
                    {cell}
                  </TTd>
                ))}
              </tr>
            ))}
          </tbody>
        </TTable>
      )}
    </TCard>
  );
}
