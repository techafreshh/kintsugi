import Link from "next/link";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";

/**
 * Public marketing/demo chrome (issue #109): skip link, brand + `Public demo`
 * badge + `Sign in` link, and a centered `main` landmark. Intentionally not
 * the authenticated app shell or tenant context.
 */
export function DemoPublicShell({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="mx-auto flex min-h-dvh w-full min-w-0 max-w-[1440px] flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Skip to main content
      </a>
      <header className="min-w-0 border-b border-border bg-card px-4 py-3 md:px-8">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-md text-sm font-semibold tracking-tight text-foreground underline-offset-4 outline-none transition-colors motion-safe:duration-150 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
            >
              <span
                aria-hidden="true"
                className="inline-block size-2.5 rounded-[2px] border border-border bg-secondary"
              />
              Kintsugi
            </Link>
            <Badge variant="outline" size="sm" className="font-mono">
              Public demo
            </Badge>
          </div>
          <Link
            href="/login"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Sign in
          </Link>
        </div>
      </header>
      <main
        id="main-content"
        className="min-w-0 flex-1 px-4 py-5 md:px-8 md:py-8"
      >
        {children}
      </main>
    </div>
  );
}
