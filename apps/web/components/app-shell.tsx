"use client";

import type React from "react";
import Link from "next/link";
import {
  Icon,
  ButtonLink,
  Separator,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/techa/reui/kit";
import { ThemeToggle } from "@/components/techa/reui/theme-toggle";
import { ShellNav } from "@/features/shell/shell-nav";

/**
 * Kintsugi app shell adapted from ReUI `AppShell2`: a collapsible ReUI
 * sidebar with the primary workspace navigation, a floating header carrying
 * the tenant-context slot and theme switch, and a `min-w-0` main column.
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
    <div className="relative min-h-dvh w-full min-w-0">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:outline-none"
      >
        Skip to main content
      </a>
      <SidebarProvider className="[--sidebar-width:260px] [--sidebar-border:transparent] [&_[data-slot=sidebar-inner]]:border [&_[data-slot=sidebar-inner]]:border-border/80 [&_[data-slot=sidebar-inner]]:shadow-xs [&_[data-slot=sidebar-menu-button][data-active]]:border [&_[data-slot=sidebar-menu-button][data-active]]:border-border/60 [&_[data-slot=sidebar-menu-button][data-active]]:bg-background! [&_[data-slot=sidebar-menu-button][data-active]]:shadow-xs">
        <Sidebar collapsible="icon" variant="floating">
          <SidebarHeader className="flex flex-row items-center justify-between gap-2 in-data-[state=collapsed]:flex-col in-data-[state=collapsed]:items-center">
            <Link
              href="/app"
              className="inline-flex min-h-10 min-w-0 items-center gap-2 px-0.5 transition-all duration-200 ease-linear"
              aria-label="Kintsugi overview"
            >
              <span className="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
                <Icon name="LayersIcon" size={16} />
              </span>
              <span className="text-sm font-semibold tracking-tight in-data-[state=collapsed]:hidden">
                Kintsugi
              </span>
            </Link>
            <SidebarTrigger className="opacity-60 hover:opacity-100 [&_svg]:transition-transform [&_svg]:duration-200 in-data-[state=collapsed]:[&_svg]:rotate-180" />
          </SidebarHeader>
          <SidebarContent>
            <ShellNav />
          </SidebarContent>
          <SidebarFooter className="gap-2">
            <Separator />
            <SidebarGroup className="p-0">
              <SidebarGroupContent>
                <ButtonLink
                  href="/docs"
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start gap-2 text-muted-foreground"
                >
                  <Icon name="BookOpenIcon" size={16} />
                  <span className="truncate">Documentation</span>
                </ButtonLink>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarFooter>
        </Sidebar>
        <SidebarInset>
          <header className="sticky top-0 z-30 flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-background/85 px-4 py-2 backdrop-blur sm:px-6">
            <SidebarTrigger className="md:hidden" />
            <div className="min-w-0 flex-1">{context}</div>
            <ThemeToggle />
          </header>
          <main
            id="main-content"
            className="min-w-0 flex-1 px-4 py-5 sm:px-6 md:px-8 md:py-8"
          >
            {children}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </div>
  );
}
