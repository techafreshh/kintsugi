"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type React from "react";
import { TeIcon } from "@/components/techa/kit";
import { iconMap } from "@/components/techa/app-ui/shared/icons.js";
import { cn } from "@/lib/utils";
import { isActiveNavPath, NAV_ITEMS } from "./nav";

const NAV_ICONS: Record<string, unknown> = {
  "/app": iconMap[19809],
  "/failures": iconMap[22830],
  "/instances": iconMap[88002],
  "/audit": iconMap[57466],
  "/reports": iconMap[16568],
  "/settings": iconMap[65174],
};

/**
 * Techa `AppSidebar1`-styled primary navigation. Active links carry
 * `aria-current="page"` and the Techa neutral surface; links use next/link.
 */
export function ShellNav({
  onNavigate,
  variant = "sidebar",
}: {
  onNavigate?: () => void;
  variant?: "sidebar" | "bar";
}): React.ReactElement {
  const pathname = usePathname();
  if (variant === "bar") {
    return (
      <nav
        aria-label="Primary"
        className="flex min-w-0 flex-wrap items-center gap-1"
      >
        {NAV_ITEMS.map((item) => {
          const active = isActiveNavPath(item.href, pathname);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              title={item.description}
              onClick={onNavigate}
              className={cn(
                "inline-flex h-8 min-w-0 shrink-0 items-center rounded-full px-2.5 text-[13px]/[16px] font-[450] transition-colors duration-[120ms] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))]",
                active
                  ? "bg-neutral-900/9 text-neutral-900 dark:bg-neutral-100/9 dark:text-neutral-100"
                  : "text-neutral-900/66 hover:text-neutral-900 dark:text-neutral-100/66 dark:hover:text-neutral-100",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    );
  }
  return (
    <nav
      aria-label="Primary"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3"
    >
      <p className="px-2 pt-2 pb-1 text-[12px]/[16px] font-normal tabular-nums text-neutral-900/66 dark:text-neutral-100/66">
        Workspace
      </p>
      <ul className="space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const active = isActiveNavPath(item.href, pathname);
          const icon = NAV_ICONS[item.href];
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                title={item.description}
                onClick={onNavigate}
                className={cn(
                  "flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-[var(--rb-r-sm,6px)] px-2 text-left text-[14px]/[16px] font-[450] text-neutral-900/80 transition-[background-color,color] duration-[120ms] ease-[cubic-bezier(0.2,0,0,1)] outline-none [&_svg]:shrink-0",
                  "hover:bg-neutral-900/5 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))]",
                  "aria-[current=page]:bg-neutral-900/9 aria-[current=page]:text-neutral-900",
                  "dark:text-neutral-100/80 dark:hover:bg-neutral-100/5 dark:hover:text-neutral-100 dark:aria-[current=page]:bg-neutral-100/9 dark:aria-[current=page]:text-neutral-100",
                )}
              >
                {icon !== undefined ? (
                  <TeIcon
                    icon={icon}
                    size={16}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                ) : null}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
