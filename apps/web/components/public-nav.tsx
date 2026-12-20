"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type React from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isPublicNavActive, PUBLIC_NAV_ITEMS } from "./public-nav-items";

/**
 * Public navigation IA (issue #110): Sign in, Demo, Benchmark, Docs rendered
 * as wrapping chips so the header stays usable down to 360px. Active links
 * carry `aria-current="page"`; Sign in uses the outlined button treatment.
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
            className={cn(
              isSignIn
                ? buttonVariants({ variant: "outline", size: "sm" })
                : "inline-flex min-h-8 items-center rounded-md px-2.5 py-1.5 text-[13px] font-medium text-muted-foreground outline-none transition-colors motion-safe:duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card",
              !isSignIn && active && "bg-accent text-accent-foreground",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
