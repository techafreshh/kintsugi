"use client";

/**
 * list-3 — adapted for Kintsugi (source: @techa/app-ui List3).
 * Techa activity feed: divided event rows with status/leading marker,
 * title, description, metadata, and empty text.
 */
import Link from "next/link";
import type React from "react";
import { TCard } from "@/components/techa/kit";

export interface ActivityRow {
  id: string;
  href?: string;
  title: React.ReactNode;
  description?: string;
  meta?: React.ReactNode;
  leading?: React.ReactNode;
}

export default function List3({
  title,
  description,
  badge,
  rows,
  emptyText,
}: {
  title: string;
  description?: string;
  badge?: React.ReactNode;
  rows: readonly ActivityRow[];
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
        <ul className="divide-y divide-neutral-900/8 dark:divide-neutral-100/8">
          {rows.map((row) => {
            const body = (
              <>
                {row.leading}
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 flex-wrap items-center gap-2 text-[14px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
                    {row.title}
                  </span>
                  {row.description !== undefined ? (
                    <span className="mt-1 block break-words text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
                      {row.description}
                    </span>
                  ) : null}
                  {row.meta !== undefined ? (
                    <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                      {row.meta}
                    </span>
                  ) : null}
                </span>
              </>
            );
            return (
              <li key={row.id} className="min-w-0">
                {row.href !== undefined ? (
                  <Link
                    href={row.href}
                    className="flex min-w-0 items-start gap-3 px-4 py-3 outline-none transition-[background-color] duration-[120ms] hover:bg-neutral-900/5 focus-visible:bg-neutral-900/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:hover:bg-neutral-100/5 dark:focus-visible:bg-neutral-100/5"
                  >
                    {body}
                  </Link>
                ) : (
                  <div className="flex min-w-0 items-start gap-3 px-4 py-3">
                    {body}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </TCard>
  );
}
