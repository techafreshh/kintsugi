"use client";

import { useRouter } from "next/navigation";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { postLogout } from "@/features/auth";
import { fetchInstances, type InstanceItem } from "@/features/instances";
import { fetchSettings } from "./client";
import { InstancesCard } from "./instances-card";
import { LimitsCard } from "./limits-card";
import { NotificationsCard } from "./notifications-card";
import { PolicyCard } from "./policy-card";
import { SettingsErrorState, SettingsLoadingState } from "./settings-states";
import { WorkspaceCard } from "./workspace-card";
import type { WorkspaceSettings } from "./types";

type SettingsPageState =
  | { status: "loading" }
  | {
      status: "ready";
      settings: WorkspaceSettings;
      instances: InstanceItem[];
    }
  | { status: "error"; message: string };

/**
 * `/settings` client screen: loads the read-only workspace settings snapshot
 * and the live instance list in parallel, exposes loading/error/empty states,
 * and signs out through the existing session transport.
 */
export function SettingsPage(): React.ReactElement {
  const router = useRouter();
  const [state, setState] = useState<SettingsPageState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const aliveRef = useRef(true);
  const signOutRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setState({ status: "loading" });
    void Promise.all([fetchSettings(), fetchInstances()]).then(
      ([settingsResult, instancesResult]) => {
        if (requestRef.current !== requestId) return;
        if (!settingsResult.ok) {
          setState({ status: "error", message: settingsResult.message });
          return;
        }
        if (!instancesResult.ok) {
          setState({ status: "error", message: instancesResult.message });
          return;
        }
        setState({
          status: "ready",
          settings: settingsResult.settings,
          instances: instancesResult.instances,
        });
      },
    );
    return () => {
      if (requestRef.current === requestId) requestRef.current += 1;
    };
  }, [reloadKey]);

  const handleRetry = useCallback((): void => {
    setReloadKey((value) => value + 1);
  }, []);

  const handleSignOut = useCallback(async (): Promise<void> => {
    if (signOutRef.current) return;
    signOutRef.current = true;
    setSigningOut(true);
    setSignOutError(null);
    const result = await postLogout();
    if (!aliveRef.current) {
      signOutRef.current = false;
      return;
    }
    if (result.ok) {
      router.replace("/login");
      return;
    }
    signOutRef.current = false;
    setSigningOut(false);
    setSignOutError(result.message ?? "Sign-out failed. Try again.");
  }, [router]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1.5">
        <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          Settings
        </h1>
        <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
          Workspace identity, instance token policy, notification channels,
          effective server limits, and the approval-only repair policy for this
          deployment.
        </p>
      </header>

      {state.status === "loading" ? (
        <SettingsLoadingState />
      ) : state.status === "error" ? (
        <SettingsErrorState message={state.message} onRetry={handleRetry} />
      ) : (
        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <WorkspaceCard
            workspace={state.settings.workspace}
            signingOut={signingOut}
            signOutError={signOutError}
            onSignOut={() => {
              void handleSignOut();
            }}
          />
          <InstancesCard instances={state.instances} />
          <NotificationsCard notifications={state.settings.notifications} />
          <LimitsCard
            capture={state.settings.capture}
            artifacts={state.settings.artifacts}
            publish={state.settings.publish}
          />
          <PolicyCard />
        </div>
      )}
    </div>
  );
}
