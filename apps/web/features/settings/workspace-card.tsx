"use client";

import type React from "react";
import {
  Badge,
  Button,
  Callout,
  Panel,
  Spinner,
  badgeVariant,
} from "@/components/techa/reui/kit";
import { roleBadgeVariant, roleLabel } from "./format";
import type { SettingsWorkspace } from "./types";

/** Workspace identity plus the session sign-out action. */
export function WorkspaceCard({
  workspace,
  signingOut,
  signOutError,
  onSignOut,
}: {
  workspace: SettingsWorkspace;
  signingOut: boolean;
  signOutError: string | null;
  onSignOut: () => void;
}): React.ReactElement {
  return (
    <Panel
      title="Workspace"
      description="Authenticated workspace identity for this browser session. Sign out to revoke the session and return to the sign-in screen."
      badge={
        <>
          <Badge variant="success-light">Verified</Badge>
          <Badge
            variant={badgeVariant(roleBadgeVariant(workspace.role))}
            className="font-mono"
          >
            {roleLabel(workspace.role)}
          </Badge>
        </>
      }
      contentClassName="flex min-w-0 flex-col gap-4"
    >
      <dl className="flex min-w-0 flex-col gap-2 text-sm">
        <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
          <dt className="text-muted-foreground shrink-0 text-xs">Tenant ID</dt>
          <dd translate="no" className="min-w-0 font-mono break-all">
            {workspace.tenantId === "" ? "—" : workspace.tenantId}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
          <dt className="text-muted-foreground shrink-0 text-xs">User ID</dt>
          <dd translate="no" className="min-w-0 font-mono break-all">
            {workspace.userId === "" ? "—" : workspace.userId}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
          <dt className="text-muted-foreground shrink-0 text-xs">Role</dt>
          <dd translate="no" className="min-w-0 font-mono">
            {workspace.role === "" ? "unknown" : workspace.role}
          </dd>
        </div>
      </dl>
      {signOutError !== null ? (
        <Callout variant="error" title="Could not sign out">
          <p className="text-pretty break-words">{signOutError}</p>
        </Callout>
      ) : null}
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Button
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
          disabled={signingOut}
          aria-busy={signingOut || undefined}
          onClick={onSignOut}
        >
          {signingOut ? <Spinner className="size-3.5" /> : null}
          Sign out
        </Button>
        <span
          aria-live="polite"
          className="text-muted-foreground text-pretty text-xs"
        >
          {signingOut
            ? "Signing out…"
            : "Ends this browser session and clears the session cookie."}
        </span>
      </div>
    </Panel>
  );
}
