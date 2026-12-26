"use client";

/**
 * data-table-1 — adapted for Kintsugi (source: @techa/app-ui DataTable1).
 * Techa card + table chrome with header/badge/description, scrollable
 * responsive table, and an empty row. Column layout and rows are data-driven.
 */
import type React from "react";
import { TCard, TTable, TTh, TTd } from "@/components/techa/kit";

export interface DataTable1Column {
  key: string;
  label: string;
  className?: string;
  align?: "left" | "right";
}

export interface DataTable1Row {
  key: string;
  cells: React.ReactNode[];
  onClick?: (event: React.MouseEvent<HTMLTableRowElement>) => void;
  className?: string;
}

export default function DataTable1({
  title,
  description,
  badge,
  tableLabel,
  columns,
  rows,
  emptyText,
  tableClassName,
}: {
  title: string;
  description?: string;
  badge?: React.ReactNode;
  tableLabel: string;
  columns: readonly DataTable1Column[];
  rows: readonly DataTable1Row[];
  emptyText: string;
  tableClassName?: string;
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            {title}
          </h2>
          {badge}
        </div>
        {description !== undefined ? (
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            {description}
          </p>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-5 text-[13px]/[18px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
          {emptyText}
        </p>
      ) : (
        <TTable aria-label={tableLabel} className={tableClassName}>
          <thead>
            <tr>
              {columns.map((column) => (
                <TTh
                  key={column.key}
                  className={`${column.align === "right" ? "text-right" : ""} ${column.className ?? ""}`}
                >
                  {column.label}
                </TTh>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.key}
                onClick={row.onClick}
                className={`group transition-[background-color] duration-[120ms] ease-[cubic-bezier(0.2,0,0,1)] hover:bg-neutral-900/5 dark:hover:bg-neutral-100/5 ${row.className ?? ""}`}
              >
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
