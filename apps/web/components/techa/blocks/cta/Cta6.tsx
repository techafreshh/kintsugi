"use client";

/**
 * cta-6 — adapted for Kintsugi (source: @techa/blocks Cta6).
 * Techa centered CTA band reused for the closing public landing prompt.
 */
import Link from "next/link";
import type React from "react";
import { buttonClass } from "@/components/techa/kit";

export default function Cta6({
  title,
  description,
  primaryHref,
  primaryLabel,
  secondaryHref,
  secondaryLabel,
}: {
  title: string;
  description: string;
  primaryHref: string;
  primaryLabel: string;
  secondaryHref?: string;
  secondaryLabel?: string;
}): React.ReactElement {
  return (
    <section className="relative w-full overflow-hidden rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-white px-4 py-10 text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100 sm:px-6">
      <div className="mx-auto flex max-w-2xl min-w-0 flex-col items-center gap-3 text-center">
        <h2 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] sm:text-[28px]/[34px]">
          {title}
        </h2>
        <p className="text-pretty text-[14px]/[22px] text-neutral-900/66 dark:text-neutral-100/66">
          {description}
        </p>
        <div className="mt-1 flex min-w-0 flex-wrap items-center justify-center gap-2">
          <Link href={primaryHref} className={buttonClass("primary", "md")}>
            {primaryLabel}
          </Link>
          {secondaryHref !== undefined && secondaryLabel !== undefined ? (
            <Link
              href={secondaryHref}
              className={buttonClass("outline", "md")}
            >
              {secondaryLabel}
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}
