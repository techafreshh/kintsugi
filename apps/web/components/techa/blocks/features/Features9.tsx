"use client";

/**
 * features-9 — adapted for Kintsugi (source: @techa/blocks Features9).
 * Techa feature-card grid reused for the public "Explore Kintsugi Cloud" links.
 */
import Link from "next/link";
import type React from "react";
import { buttonClass } from "@/components/techa/kit";

export interface Features9Item {
  key: string;
  title: string;
  description: string;
  href: string;
  cta: string;
}

export default function Features9({
  headingId = "explore-heading",
  heading,
  description,
  items,
}: {
  headingId?: string;
  heading: string;
  description: string;
  items: readonly Features9Item[];
}): React.ReactElement {
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-4"
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <h2
          id={headingId}
          className="text-balance text-[20px]/[26px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100"
        >
          {heading}
        </h2>
        <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
          {description}
        </p>
      </header>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <article
            key={item.key}
            className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-white p-4 text-neutral-900 dark:border-neutral-100/14 dark:bg-neutral-900 dark:text-neutral-100"
          >
            <h3 className="text-[16px]/[20px] font-[450] tracking-[-0.01em] text-neutral-900 dark:text-neutral-100">
              {item.title}
            </h3>
            <p className="text-[13px]/[19px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
              {item.description}
            </p>
            <Link
              href={item.href}
              className={buttonClass("outline", "sm", "mt-auto w-fit")}
            >
              {item.cta}
            </Link>
          </article>
        ))}
      </div>
    </section>
  );
}
