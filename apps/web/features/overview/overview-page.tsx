"use client";

import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchOverview } from "./client";
import { InstanceSwitcher } from "./instance-switcher";
import { OverviewCounters } from "./overview-counters";
import { OverviewInbox } from "./overview-inbox";
import { OverviewRecentFeed } from "./overview-recent-feed";
import { OverviewTopWorkflows } from "./overview-top-workflows";
import {
  OverviewEmptyState,
  OverviewErrorState,
  OverviewLoadingState,
} from "./overview-states";
import type {
  OverviewData,
  OverviewInstance,
  OverviewLoadState,
} from "./types";

function isEmptyWorkspace(overview: OverviewData): boolean {
  const counters = overview.counters;
  return (
    overview.instances.length === 0 &&
    overview.recent.length === 0 &&
    overview.inbox.length === 0 &&
    overview.topWorkflows.length === 0 &&
    counters.failures7d === 0 &&
    counters.fixReady === 0 &&
    counters.verified === 0 &&
    counters.replayTotal === 0
  );
}

/**
 * `/app` overview screen: fetches the server-computed aggregate once per
 * selected instance (and on retry), keeps the last instance list while
 * refetching, and renders counters, failure inbox, top workflows, recent feed,
 * and loading/empty/error states.
 */
export function OverviewPage(): React.ReactElement {
  const [state, setState] = useState<OverviewLoadState>({ status: "loading" });
  const [instances, setInstances] = useState<readonly OverviewInstance[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);

  useEffect(() => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setState({ status: "loading" });
    void fetchOverview(selectedInstanceId).then((result) => {
      if (requestRef.current !== requestId) return;
      if (result.ok) {
        setInstances(result.overview.instances);
        setState({ status: "ready", overview: result.overview });
        return;
      }
      setState({ status: "error", message: result.message });
    });
    return () => {
      if (requestRef.current === requestId) requestRef.current += 1;
    };
  }, [reloadKey, selectedInstanceId]);

  const handleRetry = useCallback((): void => {
    setReloadKey((value) => value + 1);
  }, []);

  const handleInstanceChange = useCallback((instanceId: string): void => {
    setSelectedInstanceId(instanceId);
  }, []);

  const loading = state.status === "loading";

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Overview
          </h1>
          <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
            Repair inbox for connected n8n instances. Failures awaiting a human
            appear first, with server-computed counters, top failing workflows,
            and the latest activity.
          </p>
        </div>
        <InstanceSwitcher
          instances={instances}
          value={selectedInstanceId}
          loading={loading}
          onValueChange={handleInstanceChange}
        />
      </header>

      {state.status === "loading" ? (
        <OverviewLoadingState />
      ) : state.status === "error" ? (
        <OverviewErrorState message={state.message} onRetry={handleRetry} />
      ) : (
        <>
          <OverviewCounters counters={state.overview.counters} />
          {isEmptyWorkspace(state.overview) ? <OverviewEmptyState /> : null}
          <OverviewInbox
            failures={state.overview.inbox}
            instances={state.overview.instances}
          />
          <OverviewTopWorkflows workflows={state.overview.topWorkflows} />
          <OverviewRecentFeed
            failures={state.overview.recent}
            instances={state.overview.instances}
          />
        </>
      )}
    </div>
  );
}
