"use client";
// navigation-12 — adapted for Kintsugi (source: @techa/blocks Navigation12).
// Marketing header chrome from the Techa nav block; links are the shared
// PublicNav so every public page keeps one exact `Public` navigation.

import Link from "next/link";
import type React from "react";
import { PublicNav } from "@/components/public-nav";

export default function Navigation12(): React.ReactElement {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-neutral-900/8 bg-white/90 backdrop-blur dark:border-neutral-100/8 dark:bg-neutral-950/90">
      <div className="mx-auto flex min-h-14 w-full max-w-[1400px] min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2 sm:px-6 lg:px-8">
        <Link
          href="/"
          translate="no"
          className="inline-flex shrink-0 items-center gap-2 rounded-full text-[15px] font-semibold tracking-tight text-neutral-900 outline-none focus-visible:ring-2 focus-visible:ring-neutral-900 dark:text-white dark:focus-visible:ring-white"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-7 items-center justify-center rounded-[8px] bg-neutral-900 text-xs font-semibold text-white dark:bg-white dark:text-neutral-950"
          >
            K
          </span>
          Kintsugi
        </Link>
        <PublicNav />
      </div>
    </header>
  );
}
