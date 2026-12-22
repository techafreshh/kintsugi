import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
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
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Workspace
          </CardTitle>
          <Badge variant="success" size="sm">
            Verified
          </Badge>
          <Badge
            variant={roleBadgeVariant(workspace.role)}
            size="sm"
            className="font-mono"
          >
            {roleLabel(workspace.role)}
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Authenticated workspace identity for this browser session. Sign out
          to revoke the session and return to the sign-in screen.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-4 pt-0">
        <dl className="flex min-w-0 flex-col gap-2 text-sm">
          <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
            <dt className="shrink-0 text-xs text-muted-foreground">
              Tenant ID
            </dt>
            <dd
              translate="no"
              className="min-w-0 break-all font-mono text-foreground"
            >
              {workspace.tenantId === "" ? "—" : workspace.tenantId}
            </dd>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
            <dt className="shrink-0 text-xs text-muted-foreground">
              User ID
            </dt>
            <dd
              translate="no"
              className="min-w-0 break-all font-mono text-foreground"
            >
              {workspace.userId === "" ? "—" : workspace.userId}
            </dd>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
            <dt className="shrink-0 text-xs text-muted-foreground">Role</dt>
            <dd
              translate="no"
              className="min-w-0 font-mono text-foreground"
            >
              {workspace.role === "" ? "unknown" : workspace.role}
            </dd>
          </div>
        </dl>
        {signOutError !== null ? (
          <Alert variant="error" className="min-w-0">
            <AlertTitle>Could not sign out</AlertTitle>
            <AlertDescription>
              <p className="break-words text-pretty">{signOutError}</p>
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            disabled={signingOut}
            loading={signingOut}
            onClick={onSignOut}
          >
            Sign out
          </Button>
          <span
            aria-live="polite"
            className="text-xs text-pretty text-muted-foreground"
          >
            {signingOut
              ? "Signing out…"
              : "Ends this browser session and clears the session cookie."}
          </span>
        </div>
      </CardPanel>
    </Card>
  );
}
