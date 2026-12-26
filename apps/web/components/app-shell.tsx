"use client";

import type React from "react";
import TechaAppShell from "@/components/techa/app-ui/app-shell/AppShell1";
import { ShellNav } from "@/features/shell/shell-nav";

/**
 * Kintsugi app shell (adapted from Techa `AppShell1` + `AppSidebar1`):
 * brand + primary nav on the left rail, mobile drawer, tenant-context header
 * slot, skip link, and a `min-w-0` main column.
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
    <TechaAppShell
      context={context}
      nav={<ShellNav />}
      mobileNav={<ShellNav variant="bar" />}
    >
      {children}
    </TechaAppShell>
  );
}
