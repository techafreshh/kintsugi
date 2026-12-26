import type React from "react";
import SettingsForm2 from "@/components/techa/app-ui/settings-form/SettingsForm2";
import { toTBadgeVariant } from "@/components/techa/kit";
import { roleBadgeVariant, roleLabel } from "./format";
import type { SettingsWorkspace } from "./types";

/** Workspace identity plus the session sign-out action (Teacha `SettingsForm2`). */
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
    <SettingsForm2
      tenantId={workspace.tenantId}
      userId={workspace.userId}
      role={workspace.role}
      roleLabel={roleLabel(workspace.role)}
      roleTone={toTBadgeVariant(roleBadgeVariant(workspace.role))}
      signingOut={signingOut}
      signOutError={signOutError}
      onSignOut={onSignOut}
    />
  );
}
