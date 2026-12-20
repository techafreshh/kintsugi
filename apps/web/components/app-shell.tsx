import Link from "next/link";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { ShellNav } from "@/features/shell/shell-nav";

/**
 * App shell chrome: brand + primary nav on the left rail at md+, stacked as
 * wrapping chips above content on narrow screens. Every grid/flex child is
 * `min-w-0` so long content never causes page-level horizontal overflow.
 */
export function AppShell({
  children,
  context,
}: {
  children: React.ReactNode;
  /** Optional header slot (tenant context) owned by the route layout. */
  context?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1440px] flex-col md:grid md:grid-cols-[14rem_minmax(0,1fr)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Skip to main content
      </a>
      <header className="min-w-0 border-b border-border bg-card px-4 py-3 md:border-b-0 md:border-r md:px-4 md:py-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 md:mb-6 md:flex-col md:items-start md:gap-1">
          <Link
            href="/app"
            className="inline-flex items-center gap-2 rounded-md text-sm font-semibold tracking-tight text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
          >
            <span
              aria-hidden="true"
              className="inline-block size-2.5 rounded-[2px] border border-border bg-secondary"
            />
            Kintsugi
          </Link>
          <div className="flex min-w-0 items-center gap-2 md:mt-1">
            <Badge variant="outline" size="sm" className="font-mono">
              v2
            </Badge>
            <span className="hidden text-xs text-muted-foreground sm:inline">
              Repair operator console
            </span>
          </div>
        </div>
        {context !== undefined ? (
          <div className="mt-3 min-w-0 md:mt-0 md:mb-4">{context}</div>
        ) : null}
        <div className="mt-3 min-w-0 md:mt-0">
          <ShellNav />
        </div>
      </header>
      <main id="main-content" className="min-w-0 px-4 py-5 md:px-8 md:py-8">
        {children}
      </main>
    </div>
  );
}
