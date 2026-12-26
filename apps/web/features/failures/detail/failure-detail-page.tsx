"use client";

import { usePathname } from "next/navigation";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/features/auth";
import { ArtifactsCard } from "./artifacts-card";
import { fetchFailureDetailForViewer } from "./preview-fallback";
import { FailureDetailHeader } from "./detail-header";
import {
  FailureDetailErrorState,
  FailureDetailLoadingState,
  FailureNotFoundState,
} from "./detail-states";
import { DiagnosisCard } from "./diagnosis-card";
import { PatchCard } from "./patch-card";
import { RecurrenceCard } from "./recurrence-card";
import { parseFailureIdFromPath } from "./paths";
import {
  REPLAY_POLL_INTERVAL_MS,
  REPLAY_POLL_MAX_ATTEMPTS,
  hasInFlightReplay,
  latestPatchForReplay,
} from "./replay-actions";
import { ReplayCard } from "./replay-card";
import { ReplayQueueControl } from "./replay-control";
import { TimelineCard } from "./timeline-card";
import { TraceCard } from "./trace-card";
import type { FailureDetail } from "./types";

type DetailLoadState =
  | { status: "loading" }
  | { status: "ready"; detail: FailureDetail }
  | { status: "not_found" }
  | { status: "error"; message: string };

/**
 * `/app/failures/[id]` client screen. The static export only ships the
 * placeholder shell, so the real id is derived from the browser pathname after
 * hydration; a request guard drops stale responses when the id changes.
 */
export function FailureDetailPage(): React.ReactElement {
  const pathname = usePathname();
  const { auth } = useAuth();
  const preview = auth?.preview === true;
  const [failureId, setFailureId] = useState<string | null>(null);
  const [state, setState] = useState<DetailLoadState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [pollGeneration, setPollGeneration] = useState(0);
  const requestRef = useRef(0);

  useEffect(() => {
    const currentPath =
      typeof window !== "undefined" ? window.location.pathname : pathname;
    const nextId = parseFailureIdFromPath(currentPath);
    setFailureId(nextId);
    if (nextId === null) setState({ status: "not_found" });
  }, [pathname]);

  useEffect(() => {
    if (failureId === null) return;
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setState({ status: "loading" });
    void fetchFailureDetailForViewer(failureId, preview).then((result) => {
      if (requestRef.current !== requestId) return;
      if (result.ok) {
        setState({ status: "ready", detail: result.detail });
        return;
      }
      if (result.error === "not_found") {
        setState({ status: "not_found" });
        return;
      }
      setState({ status: "error", message: result.message });
    });
    return () => {
      if (requestRef.current === requestId) requestRef.current += 1;
    };
  }, [failureId, reloadKey, preview]);

  useEffect(() => {
    if (failureId === null || pollGeneration === 0) return;
    const currentFailureId = failureId;
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function pollOnce(): Promise<void> {
      if (cancelled) return;
      const requestId = requestRef.current + 1;
      requestRef.current = requestId;
      const result = await fetchFailureDetailForViewer(
        currentFailureId,
        preview,
      );
      if (cancelled || requestRef.current !== requestId) return;
      if (result.ok) {
        setState({ status: "ready", detail: result.detail });
        if (
          result.detail.replays.length > 0 &&
          !hasInFlightReplay(result.detail.replays)
        ) {
          return;
        }
        scheduleNext();
        return;
      }
      if (result.error === "not_found") {
        setState({ status: "not_found" });
        return;
      }
      scheduleNext();
    }

    function scheduleNext(): void {
      if (cancelled || attempts >= REPLAY_POLL_MAX_ATTEMPTS) return;
      attempts += 1;
      timer = setTimeout(() => {
        void pollOnce();
      }, REPLAY_POLL_INTERVAL_MS);
    }

    scheduleNext();
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [failureId, pollGeneration, preview]);

  const handleRetry = useCallback((): void => {
    setReloadKey((value) => value + 1);
  }, []);

  const handleReplayQueued = useCallback((): void => {
    setPollGeneration((value) => value + 1);
    setReloadKey((value) => value + 1);
  }, []);

  const handleDismissed = useCallback((detail: FailureDetail): void => {
    // Drop any in-flight detail GET (such as the replay poll) that started
    // before the dismiss POST so a stale pre-dismiss payload cannot revert the
    // dismissed state; restart polling when a replay is still running.
    requestRef.current += 1;
    setState({ status: "ready", detail });
    if (hasInFlightReplay(detail.replays)) {
      setPollGeneration((value) => value + 1);
    }
  }, []);

  if (state.status === "loading") return <FailureDetailLoadingState />;
  if (state.status === "not_found") return <FailureNotFoundState />;
  if (state.status === "error") {
    return (
      <FailureDetailErrorState message={state.message} onRetry={handleRetry} />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <FailureDetailHeader
        detail={state.detail}
        preview={preview}
        onDismissed={handleDismissed}
      />
      <TimelineCard nodes={state.detail.timeline} />
      <DiagnosisCard
        diagnosis={state.detail.diagnosis}
        refusalReason={state.detail.refusalReason}
      />
      <RecurrenceCard detail={state.detail} />
      <TraceCard traces={state.detail.traces} />
      <PatchCard patches={state.detail.patches} />
      <ReplayCard
        replays={state.detail.replays}
        action={
          <ReplayQueueControl
            key={state.detail.id}
            patch={latestPatchForReplay(state.detail.patches)}
            onQueued={handleReplayQueued}
          />
        }
      />
      <ArtifactsCard artifacts={state.detail.artifacts} />
    </div>
  );
}
