"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type React from "react";
import {
  Icon,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/techa/reui/kit";
import { isActiveNavPath, NAV_ITEMS } from "./nav";

const NAV_ICONS: Record<string, string> = {
  "/app": "LayoutDashboardIcon",
  "/failures": "ListTodoIcon",
  "/instances": "ServerIcon",
  "/audit": "ScrollTextIcon",
  "/reports": "BarChart3Icon",
  "/settings": "SettingsIcon",
};

/**
 * ReUI `AppShell2` sidebar navigation. Active links carry `aria-current="page"`
 * and ReUI's active sidebar surface; links use next/link.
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
              className={`inline-flex h-8 min-w-0 shrink-0 items-center rounded-full px-2.5 text-sm font-medium transition-colors ${
                active
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    );
  }
  return (
    <nav aria-label="Primary" className="min-h-0">
      <SidebarGroup>
        <SidebarGroupLabel>Workspace</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {NAV_ITEMS.map((item) => {
              const active = isActiveNavPath(item.href, pathname);
              const icon = NAV_ICONS[item.href] ?? "CircleIcon";
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    isActive={active}
                    tooltip={item.label}
                    render={
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        title={item.description}
                        onClick={onNavigate}
                      />
                    }
                  >
                    <Icon name={icon} size={16} />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </nav>
  );
}
