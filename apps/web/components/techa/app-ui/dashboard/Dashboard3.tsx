"use client";

/**
 * dashboard-3 — adapted for Kintsugi (source: @techa/app-ui Dashboard3).
 * Techa dashboard canvas + toolbar; the stat-tile grid is reused by the
 * overview counters, while the original chart demo content is replaced by
 * the screen `children`.
 */
import type React from "react";

export interface StatTile {
  label: string;
  value: string;
  hint: string;
}

export function StatTileGrid({
  tiles,
  className,
}: {
  tiles: readonly StatTile[];
  className?: string;
}): React.ReactElement {
  return (
    <div
      className={`grid min-w-0 grid-cols-1 gap-px overflow-hidden rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-neutral-900/8 text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-100/8 dark:text-neutral-100 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 ${className ?? ""}`}
    >
      {tiles.map((tile) => (
        <div
          key={tile.label}
          className="flex min-w-0 flex-col gap-1.5 bg-white px-4 py-3.5 dark:bg-neutral-900"
        >
          <p className="text-[12px]/[16px] font-normal tracking-wide text-neutral-900/66 uppercase tabular-nums dark:text-neutral-100/66">
            {tile.label}
          </p>
          <p className="break-words font-mono text-[24px]/[28px] font-[450] tabular-nums text-neutral-900 dark:text-neutral-100">
            {tile.value}
          </p>
          <p className="mt-auto text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
            {tile.hint}
          </p>
        </div>
      ))}
    </div>
  );
}

export default function Dashboard3({
  title,
  description,
  actions,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]">
            {title}
          </h1>
          {description !== undefined ? (
            <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
              {description}
            </p>
          ) : null}
        </div>
        {actions}
      </header>
      {children}
    </div>
  );
}
