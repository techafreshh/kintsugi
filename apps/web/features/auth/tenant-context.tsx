"use client";

import type React from "react";
import { TBadge, TSkeleton } from "@/components/techa/kit";
import { useAuth } from "./auth-context";

/**
 * Header slot showing the `/api/auth/me` tenant context (Teacha header chrome):
 * Verified/Preview badge, role, and monospace tenant/user IDs. Hidden until
 * authenticated.
 */
export function TenantContext(): React.ReactElement | null {
  const { status, auth } = useAuth();

  if (status === "loading") {
    return (
      <div
        aria-label="Tenant context"
        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
      >
        <TSkeleton className="h-5 w-16" />
        <TSkeleton className="h-5 w-12" />
        <TSkeleton className="h-3 w-40 max-w-full" />
        <span className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
          Loading…
        </span>
      </div>
    );
  }

  if (status !== "authenticated" || auth === null) return null;

  return (
    <div
      aria-label="Tenant context"
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px]/[16px]"
    >
      {auth.preview === true ? (
        <TBadge variant="outline">Preview</TBadge>
      ) : (
        <TBadge variant="success">Verified</TBadge>
      )}
      <TBadge variant="outline" className="font-mono">
        {auth.role}
      </TBadge>
      <dl className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <dt className="shrink-0 text-neutral-900/66 dark:text-neutral-100/66">
            Tenant
          </dt>
          <dd className="min-w-0 break-all font-mono text-neutral-900 dark:text-neutral-100">
            {auth.tenant_id}
          </dd>
        </div>
        <div className="flex min-w-0 items-baseline gap-1.5">
          <dt className="shrink-0 text-neutral-900/66 dark:text-neutral-100/66">
            User
          </dt>
          <dd className="min-w-0 break-all font-mono text-neutral-900 dark:text-neutral-100">
            {auth.user_id}
          </dd>
        </div>
      </dl>
    </div>
  );
}
