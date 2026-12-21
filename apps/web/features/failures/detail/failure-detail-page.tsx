"use client";

import { usePathname } from "next/navigation";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArtifactsCard } from "./artifacts-card";
import { fetchFailureDetail } from "./client";
import { FailureDetailHeader } from "./detail-header";
import {
  FailureDetailErrorState,
  FailureDetailLoadingState,
  FailureNotFoundState,
} from "./detail-states";
import { DiagnosisCard } from "./diagnosis-card";
import { PatchCard } from "./patch-card";
import { parseFailureIdFromPath } from "./paths";
import { ReplayCard } from "./replay-card";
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
  const [failureId, setFailureId] = useState<string | null>(null);
  const [state, setState] = useState<DetailLoadState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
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
    void fetchFailureDetail(failureId).then((result) => {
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
  }, [failureId, reloadKey]);

  const handleRetry = useCallback((): void => {
    setReloadKey((value) => value + 1);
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
      <FailureDetailHeader detail={state.detail} />
      <TimelineCard nodes={state.detail.timeline} />
      <DiagnosisCard
        diagnosis={state.detail.diagnosis}
        refusalReason={state.detail.refusalReason}
      />
      <TraceCard traces={state.detail.traces} />
      <PatchCard patches={state.detail.patches} />
      <ReplayCard replays={state.detail.replays} />
      <ArtifactsCard artifacts={state.detail.artifacts} />
    </div>
  );
}
