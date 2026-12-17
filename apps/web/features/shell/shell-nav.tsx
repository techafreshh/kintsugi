"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { NAV_ITEMS } from "./nav";

/**
 * Primary navigation links. Active link carries `aria-current="page"` and an
 * accent surface; wraps as chips on narrow viewports, stacks in the rail on
 * desktop.
 */
export function ShellNav(): React.ReactElement {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Primary"
      className="flex flex-wrap items-center gap-1 md:flex-col md:items-stretch md:gap-0.5"
    >
      {NAV_ITEMS.map((item) => {
        const active = item.href === "/" ? pathname === "/" : pathname?.startsWith(item.href) === true;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-8 items-center rounded-md px-2.5 py-1.5 text-[13px] font-medium text-muted-foreground outline-none transition-colors motion-safe:duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card",
              active && "bg-accent text-accent-foreground",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
