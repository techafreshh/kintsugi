"use client";
// app-sidebar-1 — adapted for Kintsugi (source: @techa/app-ui AppSidebar1).
// Techa neutral surface, brand row, and mobile close affordance preserved;
// demo nav/content replaced by the `children` slot (ShellNav) and Kintsugi copy.

import Link from "next/link";
import type React from "react";
import { TeIcon } from "@/components/techa/kit";
import { iconMap } from "../shared/icons.js";

const closeIcon = iconMap[89289];

export default function AppSidebar({
  children,
  onClose,
}: {
  children: React.ReactNode;
  onClose?: () => void;
}): React.ReactElement {
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col border-r border-neutral-900/8 bg-white text-neutral-900 dark:border-neutral-100/8 dark:bg-neutral-900 dark:text-neutral-100">
      <div className="flex h-14 shrink-0 items-center gap-2.5 px-4 pr-2">
        <span
          aria-hidden="true"
          className="inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-[var(--rb-r-sm,6px)] bg-[var(--rb-accent,var(--primary))] text-[14px]/[16px] font-[450] text-[var(--rb-accent-fg,var(--primary-foreground))] select-none"
        >
          K
        </span>
        <div className="min-w-0 flex-1">
          <Link
            href="/app"
            className="block truncate rounded-[var(--rb-r-sm,6px)] text-[14px]/[16px] font-[450] text-neutral-900 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:text-neutral-100"
          >
            Kintsugi
          </Link>
          <p className="truncate text-[12px]/[16px] font-normal text-neutral-900/66 dark:text-neutral-100/66">
            Repair operator console
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            aria-label="Close navigation"
            onClick={onClose}
            className="relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--rb-r-sm,6px)] bg-transparent text-neutral-900 transition-[color,background-color] duration-[120ms] hover:bg-neutral-900/5 active:bg-neutral-900/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:text-neutral-100 dark:hover:bg-neutral-100/5 dark:active:bg-neutral-100/8"
          >
            <TeIcon
              icon={closeIcon}
              size={16}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </button>
        ) : null}
      </div>
      {children}
      <div className="shrink-0 border-t border-neutral-900/8 px-4 py-3 dark:border-neutral-100/8">
        <p className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
          Every repair decision is audit logged.
        </p>
      </div>
    </div>
  );
}
