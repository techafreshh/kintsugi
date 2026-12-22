"use client";

import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "./auth-context";

/**
 * Header slot showing the `/api/auth/me` tenant context: verified session
 * badge, role, and monospace tenant/user IDs. Hidden until authenticated.
 */
export function TenantContext(): React.ReactElement | null {
  const { status, auth } = useAuth();

  if (status === "loading") {
    return (
      <div
        aria-label="Tenant context"
        className="flex min-w-0 flex-col gap-1.5"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-12" />
        </div>
        <Skeleton className="h-3 w-full max-w-52" />
        <Skeleton className="h-3 w-4/5 max-w-44" />
        <span className="text-xs text-muted-foreground">Loading…</span>
      </div>
    );
  }

  if (status !== "authenticated" || auth === null) return null;

  return (
    <div
      aria-label="Tenant context"
      className="flex min-w-0 flex-col gap-1 text-xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {auth.preview === true ? (
          <Badge variant="outline" size="sm">
            Preview
          </Badge>
        ) : (
          <Badge variant="success" size="sm">
            Verified
          </Badge>
        )}
        <Badge variant="outline" size="sm" className="font-mono">
          {auth.role}
        </Badge>
      </div>
      <dl className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <dt className="shrink-0 text-muted-foreground">Tenant</dt>
          <dd className="min-w-0 break-all font-mono text-foreground">
            {auth.tenant_id}
          </dd>
        </div>
        <div className="flex min-w-0 items-baseline gap-1.5">
          <dt className="shrink-0 text-muted-foreground">User</dt>
          <dd className="min-w-0 break-all font-mono text-foreground">
            {auth.user_id}
          </dd>
        </div>
      </dl>
    </div>
  );
}
