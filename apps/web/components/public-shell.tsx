import Link from "next/link";
import type React from "react";
import { Icon } from "@/components/techa/reui/kit";
import { ThemeToggle } from "@/components/techa/reui/theme-toggle";
import { PublicNav } from "./public-nav";

const FOOTER_LINKS = [
  { href: "/demo", label: "Demo" },
  { href: "/bench", label: "Benchmark" },
  { href: "/docs", label: "Docs" },
] as const;

/**
 * Public page chrome adapted from ReUI `Navbar1` + `Footer14`: skip link,
 * sticky public header with the single `Public` nav and theme toggle, a
 * centered `main` landmark, and the public footer. No auth shell or tenant
 * providers.
 */
export function PublicShell({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-h-dvh w-full min-w-0 flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:outline-none"
      >
        Skip to main content
      </a>
      <header className="border-border bg-background/85 sticky top-0 z-40 border-b backdrop-blur">
        <div className="mx-auto flex w-full max-w-[1400px] min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="flex min-w-0 items-center gap-2.5"
            aria-label="Kintsugi home"
          >
            <span className="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
              <Icon name="LayersIcon" size={16} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="cn-font-heading text-sm leading-tight font-semibold tracking-tight">
                Kintsugi
              </span>
              <span className="text-muted-foreground text-[10px] leading-tight tracking-wider uppercase">
                Cloud
              </span>
            </span>
          </Link>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <PublicNav />
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main
        id="main-content"
        className="mx-auto w-full min-w-0 max-w-[1400px] flex-1 px-4 py-6 sm:px-6 md:py-10 lg:px-8"
      >
        {children}
      </main>
      <footer className="border-border bg-muted/20 border-t">
        <div className="mx-auto flex w-full max-w-[1400px] min-w-0 flex-col gap-4 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="cn-font-heading text-sm font-semibold tracking-tight">
              Kintsugi Cloud
            </span>
            <span className="text-muted-foreground text-xs">
              Self-repairing agent for n8n — every break becomes a golden seam.
            </span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-4 text-sm">
            {FOOTER_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
              >
                {link.label}
              </Link>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
}
