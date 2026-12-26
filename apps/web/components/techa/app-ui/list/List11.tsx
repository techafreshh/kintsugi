"use client";

/**
 * list-11 — adapted for Kintsugi (source: @techa/app-ui List11).
 * Techa leaderboard table: rank, primary/secondary columns, and a numeric
 * value column, with an empty row and optional header badge.
 */
import Link from "next/link";
import type React from "react";
import { TCard } from "@/components/techa/kit";

export interface RankedRow {
  key: string;
  rank: number;
  href?: string;
  primary: React.ReactNode;
  secondary?: React.ReactNode;
  value: React.ReactNode;
}

export default function List11({
  title,
  description,
  badge,
  tableLabel,
  primaryLabel,
  valueLabel,
  rows,
  emptyText,
}: {
  title: string;
  description?: string;
  badge?: React.ReactNode;
  tableLabel: string;
  primaryLabel: string;
  valueLabel: string;
  rows: readonly RankedRow[];
  emptyText: string;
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
        <div className="min-w-0 overflow-x-auto">
          <table
            aria-label={tableLabel}
            className="w-full border-separate border-spacing-0 text-left text-[14px]/[20px]"
          >
            <thead>
              <tr>
                <th
                  scope="col"
                  className="h-8 border-b border-neutral-900/8 bg-white px-3 text-left align-middle text-[12px]/[16px] font-normal whitespace-nowrap text-neutral-900/66 first:ps-4 last:pe-4 dark:border-neutral-100/8 dark:bg-neutral-900 dark:text-neutral-100/66"
                >
                  #
                </th>
                <th
                  scope="col"
                  className="h-8 border-b border-neutral-900/8 bg-white px-3 text-left align-middle text-[12px]/[16px] font-normal whitespace-nowrap text-neutral-900/66 dark:border-neutral-100/8 dark:bg-neutral-900 dark:text-neutral-100/66"
                >
                  {primaryLabel}
                </th>
                <th
                  scope="col"
                  className="h-8 border-b border-neutral-900/8 bg-white px-3 text-right align-middle text-[12px]/[16px] font-normal whitespace-nowrap text-neutral-900/66 last:pe-4 dark:border-neutral-100/8 dark:bg-neutral-900 dark:text-neutral-100/66"
                >
                  {valueLabel}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.key}
                  className="group transition-[background-color] duration-[120ms] hover:bg-neutral-900/5 dark:hover:bg-neutral-100/5"
                >
                  <td className="border-b border-neutral-900/8 px-3 py-2.5 align-middle font-[450] tabular-nums text-neutral-900/66 first:ps-4 last:border-b-0 dark:border-neutral-100/8 dark:text-neutral-100/66">
                    {row.rank}
                  </td>
                  <td className="border-b border-neutral-900/8 px-3 py-2.5 align-middle last:border-b-0 dark:border-neutral-100/8">
                    {row.href !== undefined ? (
                      <Link href={row.href} className="flex min-w-0 flex-col gap-0.5">
                        <span className="break-words text-[14px]/[18px] font-[450] text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-100">
                          {row.primary}
                        </span>
                        {row.secondary !== undefined ? (
                          <span
                            translate="no"
                            className="break-all font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
                          >
                            {row.secondary}
                          </span>
                        ) : null}
                      </Link>
                    ) : (
                      <span className="break-words font-[450] text-neutral-900 dark:text-neutral-100">
                        {row.primary}
                      </span>
                    )}
                  </td>
                  <td className="border-b border-neutral-900/8 px-3 py-2.5 text-right align-middle font-mono text-[13px]/[18px] tabular-nums text-neutral-900 last:border-b-0 last:pe-4 dark:border-neutral-100/8 dark:text-neutral-100">
                    {row.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TCard>
  );
}
