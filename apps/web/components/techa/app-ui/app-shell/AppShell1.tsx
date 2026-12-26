"use client";
// app-shell-1 — adapted for Kintsugi (source: @techa/app-ui AppShell1).
// Techa shell chrome: mobile drawer, desktop rail, top bar with the
// tenant-context slot, skip link, and a min-w-0 main column.

import type React from "react";
import { useEffect, useRef, useState } from "react";
import AppSidebar from "../app-sidebar/AppSidebar1";
import { TeIcon } from "@/components/techa/kit";
import { iconMap } from "../shared/icons.js";

const menuIcon = iconMap[1836];

export default function AppShell({
  children,
  context,
  nav,
  mobileNav,
}: {
  children: React.ReactNode;
  context?: React.ReactNode;
  nav: React.ReactNode;
  mobileNav?: React.ReactNode;
}): React.ReactElement {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        triggerRef.current?.focus?.();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => {
      const first =
        drawerRef.current?.querySelector<HTMLElement>("button, a") ?? null;
      first?.focus?.();
    });
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [drawerOpen]);

  return (
    <div className="relative flex min-h-dvh w-full min-w-0 bg-neutral-950 text-neutral-900 dark:text-neutral-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-[var(--rb-r-sm,6px)] focus:bg-neutral-100 focus:px-3 focus:py-2 focus:text-[14px]/[16px] focus:font-[450] focus:text-neutral-900 focus:outline-none"
      >
        Skip to main content
      </a>

      <aside className="hidden w-64 shrink-0 lg:flex lg:sticky lg:top-0 lg:h-dvh">
        <AppSidebar>{nav}</AppSidebar>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-neutral-900/8 bg-white/95 px-4 py-2 backdrop-blur sm:px-6 dark:border-neutral-100/8 dark:bg-neutral-900/95">
          <button
            ref={triggerRef}
            type="button"
            aria-label="Open navigation"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
            className="relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--rb-r-sm,6px)] bg-transparent text-neutral-900 hover:bg-neutral-900/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] lg:hidden dark:text-neutral-100 dark:hover:bg-neutral-100/5"
          >
            <TeIcon
              icon={menuIcon}
              size={16}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </button>
          <div className="min-w-0 flex-1">{context}</div>
          {!drawerOpen && mobileNav !== undefined ? (
            <div className="w-full min-w-0 lg:hidden">{mobileNav}</div>
          ) : null}
        </header>

        <main
          id="main-content"
          className="min-w-0 flex-1 px-4 py-5 sm:px-6 md:px-8 md:py-8"
        >
          {children}
        </main>
      </div>

      {drawerOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation overlay"
            tabIndex={-1}
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 cursor-pointer bg-neutral-900/25 dark:bg-neutral-950/60"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col shadow-[0_12px_24px_-12px_rgb(0_0_0/0.2)] dark:shadow-[0_12px_24px_-12px_rgb(0_0_0/0.6)]"
          >
            <div ref={drawerRef} className="flex h-full min-h-0 flex-col">
              <AppSidebar onClose={() => setDrawerOpen(false)}>{nav}</AppSidebar>
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
