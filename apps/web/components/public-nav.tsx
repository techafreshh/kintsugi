"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type React from "react";
import { isPublicNavActive, PUBLIC_NAV_ITEMS } from "./public-nav-items";

/**
 * Public navigation (adapted from Techa blocks `Navigation12`): exact
 * Sign in → Demo → Benchmark → Docs chip row inside the single `Public` nav,
 * active links carry `aria-current="page"`.
 */
export function PublicNav(): React.ReactElement {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Public"
      className="flex min-w-0 flex-wrap items-center gap-1"
    >
      {PUBLIC_NAV_ITEMS.map((item) => {
        const active = isPublicNavActive(item.href, pathname);
        const isSignIn = item.href === "/login";
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={
              isSignIn
                ? "inline-flex h-8 shrink-0 items-center justify-center rounded-full border border-neutral-900/12 px-3 text-[14px]/[16px] font-[450] text-neutral-900 transition-colors duration-200 hover:bg-neutral-900/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900 dark:border-neutral-100/14 dark:text-neutral-100 dark:hover:bg-neutral-100/5 dark:focus-visible:ring-neutral-100"
                : `inline-flex h-8 shrink-0 items-center justify-center rounded-full px-3 text-[14px]/[16px] font-[450] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900 dark:focus-visible:ring-neutral-100 ${
                    active
                      ? "bg-neutral-900/9 text-neutral-900 dark:bg-neutral-100/9 dark:text-neutral-100"
                      : "text-neutral-900/66 hover:text-neutral-900 dark:text-neutral-100/66 dark:hover:text-neutral-100"
                  }`
            }
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
