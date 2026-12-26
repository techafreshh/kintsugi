"use client";
// footer-14 — adapted for Kintsugi (source: @techa/blocks Footer14).
// Techa footer chrome, adapted to the public Kintsugi links.

import Link from "next/link";
import type React from "react";

const LINKS = [
  { label: "Demo", href: "/demo" },
  { label: "Benchmark", href: "/bench" },
  { label: "Docs", href: "/docs" },
];

export default function Footer14(): React.ReactElement {
  return (
    <footer className="relative w-full overflow-hidden border-t border-neutral-900/8 bg-white px-4 dark:border-neutral-100/8 dark:bg-neutral-950 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-[1400px] min-w-0 flex-col gap-4 py-8 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-7 items-center justify-center rounded-[8px] bg-neutral-900 text-xs font-semibold text-white dark:bg-white dark:text-neutral-950"
          >
            K
          </span>
          <div className="min-w-0">
            <p className="text-[15px] font-semibold tracking-tight text-neutral-900 dark:text-white">
              Kintsugi
            </p>
            <p className="text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
              Every break becomes a golden seam.
            </p>
          </div>
        </div>
        <nav aria-label="Footer" className="min-w-0">
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="rounded-full text-[14px]/[16px] font-[450] text-neutral-900/80 transition-colors duration-200 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900 dark:text-neutral-100/80 dark:hover:text-neutral-100 dark:focus-visible:ring-neutral-100"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <p className="text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          © 2026 Kintsugi Cloud
        </p>
      </div>
    </footer>
  );
}
