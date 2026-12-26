"use client";

/**
 * list-8 — adapted for Kintsugi (source: @techa/app-ui List8).
 * Techa inbox panel: header with title + count badge, divided rows with
 * status glyph, preview text, metadata, and an optional footer link.
 */
import Link from "next/link";
import type React from "react";
import { TCard } from "@/components/techa/kit";

export interface InboxRow {
  id: string;
  href: string;
  title: React.ReactNode;
  preview: string;
  meta?: React.ReactNode;
  leading?: React.ReactNode;
}

export default function List8({
  title,
  description,
  badge,
  rows,
  emptyText,
  footer,
}: {
  title: string;
  description?: string;
  badge?: React.ReactNode;
  rows: readonly InboxRow[];
  emptyText: string;
  footer?: React.ReactNode;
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
          {rows.map((row) => (
            <li key={row.id} className="min-w-0">
              <Link
                href={row.href}
                className="flex min-w-0 items-start gap-3 px-4 py-3 outline-none transition-[background-color] duration-[120ms] hover:bg-neutral-900/5 focus-visible:bg-neutral-900/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:hover:bg-neutral-100/5 dark:focus-visible:bg-neutral-100/5"
              >
                <span
                  aria-hidden="true"
                  className="mt-1 inline-flex size-2 shrink-0 rounded-full bg-neutral-900/40 dark:bg-neutral-100/40"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    {row.leading}
                    <span className="min-w-0 break-words text-[14px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
                      {row.title}
                    </span>
                  </span>
                  <span className="mt-1 block break-words text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
                    {row.preview}
                  </span>
                  {row.meta !== undefined ? (
                    <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                      {row.meta}
                    </span>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {footer !== undefined ? (
        <div className="border-t border-neutral-900/8 px-4 py-3 dark:border-neutral-100/8">
          {footer}
        </div>
      ) : null}
    </TCard>
  );
}
