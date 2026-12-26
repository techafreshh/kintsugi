"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type React from "react";
import { isPublicNavActive, PUBLIC_NAV_ITEMS } from "./public-nav-items";

/**
 * Public navigation adapted from ReUI `Navbar1`: exact Sign in → Demo →
 * Benchmark → Docs link row inside the single `Public` nav, active links
 * carry `aria-current="page"`.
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
        const base =
          "inline-flex h-8 shrink-0 items-center justify-center rounded-full px-3 text-sm font-medium transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={
              isSignIn
                ? `${base} border border-border bg-background text-foreground hover:bg-muted`
                : active
                  ? `${base} bg-accent text-accent-foreground`
                  : `${base} text-muted-foreground hover:bg-muted hover:text-foreground`
            }
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
