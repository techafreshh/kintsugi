"use client";

/**
 * settings-form-2 — adapted for Kintsugi (source: @techa/app-ui SettingsForm2).
 * Techa profile/account card reused for workspace identity and sign-out.
 */
import type React from "react";
import type { TBadgeVariant } from "@/components/techa/kit";
import { TAlert, TBadge, TButton, TCard } from "@/components/techa/kit";

export default function SettingsForm2({
  tenantId,
  userId,
  role,
  roleLabel,
  roleTone,
  signingOut,
  signOutError,
  onSignOut,
}: {
  tenantId: string;
  userId: string;
  role: string;
  roleLabel: string;
  roleTone: TBadgeVariant;
  signingOut: boolean;
  signOutError: string | null;
  onSignOut: () => void;
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 px-4 py-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Workspace
          </h2>
          <TBadge variant="success">Verified</TBadge>
          <TBadge variant={roleTone} className="font-mono">
            {roleLabel}
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Authenticated workspace identity for this browser session. Sign out
          to revoke the session and return to the sign-in screen.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-4 px-4 pb-3.5">
        <dl className="flex min-w-0 flex-col gap-2 text-[13px]/[18px]">
          <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
            <dt className="shrink-0 text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              Tenant ID
            </dt>
            <dd
              translate="no"
              className="min-w-0 font-mono break-all text-neutral-900 dark:text-neutral-100"
            >
              {tenantId === "" ? "—" : tenantId}
            </dd>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
            <dt className="shrink-0 text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              User ID
            </dt>
            <dd
              translate="no"
              className="min-w-0 font-mono break-all text-neutral-900 dark:text-neutral-100"
            >
              {userId === "" ? "—" : userId}
            </dd>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
            <dt className="shrink-0 text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              Role
            </dt>
            <dd
              translate="no"
              className="min-w-0 font-mono text-neutral-900 dark:text-neutral-100"
            >
              {role === "" ? "unknown" : role}
            </dd>
          </div>
        </dl>
        {signOutError !== null ? (
          <TAlert variant="error" title="Could not sign out">
            <p className="text-pretty break-words">{signOutError}</p>
          </TAlert>
        ) : null}
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <TButton
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            disabled={signingOut}
            loading={signingOut}
            onClick={onSignOut}
          >
            Sign out
          </TButton>
          <span
            aria-live="polite"
            className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
          >
            {signingOut
              ? "Signing out…"
              : "Ends this browser session and clears the session cookie."}
          </span>
        </div>
      </div>
    </TCard>
  );
}
