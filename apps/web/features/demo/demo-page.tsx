"use client";

import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PublicShell } from "@/components/public-shell";
import { TBadge } from "@/components/techa/kit";
import { DemoBanner } from "./demo-banner";
import { DemoDetailPreview } from "./demo-detail-preview";
import { DemoFailuresTable } from "./demo-failures-table";
import {
  DemoDetailLoadingState,
  DemoEmptyState,
  DemoErrorState,
  DemoLoadingState,
  DemoNotFoundState,
} from "./demo-states";
import { fetchDemoDetail, fetchDemoOverview } from "./client";
import type {
  DemoDetail,
  DemoFailureListItem,
  DemoOverview,
} from "./types";

type OverviewState =
  | { status: "loading" }
  | { status: "ready"; overview: DemoOverview }
  | { status: "not_found" }
  | { status: "error"; message: string };

type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; detail: DemoDetail }
  | { status: "not_found" }
  | { status: "error"; message: string };

const NO_FAILURES: readonly DemoFailureListItem[] = [];

/**
 * Public `/demo` client screen (issue #109): loads the seeded demo overview,
 * auto-selects the first failure, and fetches the selected detail preview with
 * stale-request guards. The `Demo data` banner renders unconditionally.
 */
export function DemoPage(): React.ReactElement {
  const [overviewState, setOverviewState] = useState<OverviewState>({
    status: "loading",
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailState, setDetailState] = useState<DetailState>({
    status: "idle",
  });
  const [overviewReloadKey, setOverviewReloadKey] = useState(0);
  const [detailReloadKey, setDetailReloadKey] = useState(0);
  const overviewRequestRef = useRef(0);
  const detailRequestRef = useRef(0);

  useEffect(() => {
    const requestId = overviewRequestRef.current + 1;
    overviewRequestRef.current = requestId;
    setOverviewState({ status: "loading" });
    void fetchDemoOverview().then((result) => {
      if (overviewRequestRef.current !== requestId) return;
      if (!result.ok) {
        setSelectedId(null);
        if (result.error === "not_found") {
          setOverviewState({ status: "not_found" });
          return;
        }
        setOverviewState({ status: "error", message: result.message });
        return;
      }
      setOverviewState({ status: "ready", overview: result.overview });
      const failures = result.overview.failures;
      setSelectedId((current) => {
        if (current !== null && failures.some((item) => item.id === current)) {
          return current;
        }
        return failures[0]?.id ?? null;
      });
    });
    return () => {
      if (overviewRequestRef.current === requestId) {
        overviewRequestRef.current += 1;
      }
    };
  }, [overviewReloadKey]);

  useEffect(() => {
    if (selectedId === null) {
      detailRequestRef.current += 1;
      setDetailState({ status: "idle" });
      return;
    }
    const requestId = detailRequestRef.current + 1;
    detailRequestRef.current = requestId;
    setDetailState({ status: "loading" });
    void fetchDemoDetail(selectedId).then((result) => {
      if (detailRequestRef.current !== requestId) return;
      if (result.ok) {
        setDetailState({ status: "ready", detail: result.detail });
        return;
      }
      if (result.error === "not_found") {
        setDetailState({ status: "not_found" });
        return;
      }
      setDetailState({ status: "error", message: result.message });
    });
    return () => {
      if (detailRequestRef.current === requestId) {
        detailRequestRef.current += 1;
      }
    };
  }, [selectedId, detailReloadKey]);

  const handleRetryOverview = useCallback((): void => {
    setOverviewReloadKey((value) => value + 1);
  }, []);

  const handleRetryDetail = useCallback((): void => {
    setDetailReloadKey((value) => value + 1);
  }, []);

  const handleSelect = useCallback((id: string): void => {
    setSelectedId(id);
  }, []);

  const failures =
    overviewState.status === "ready"
      ? overviewState.overview.failures
      : NO_FAILURES;

  return (
    <PublicShell>
      <div className="flex min-w-0 flex-col gap-4">
        <DemoBanner />
        <header className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]">
              Public demo
            </h1>
            <TBadge variant="outline" className="font-mono">
              Read-only
            </TBadge>
          </div>
          <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
            Inspect sample failures from a demo n8n workspace, then select one
            to preview its execution timeline, diagnosis, patch diff, and
            replay report.
          </p>
        </header>
        {overviewState.status === "loading" ? (
          <DemoLoadingState />
        ) : overviewState.status === "not_found" ? (
          <DemoNotFoundState />
        ) : overviewState.status === "error" ? (
          <DemoErrorState
            message={overviewState.message}
            onRetry={handleRetryOverview}
          />
        ) : failures.length === 0 ? (
          <DemoEmptyState />
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            <DemoFailuresTable
              failures={failures}
              selectedId={selectedId}
              onSelect={handleSelect}
            />
            <section
              id="demo-detail-preview"
              aria-label="Failure preview"
              className="flex min-w-0 flex-col gap-4"
            >
              {detailState.status === "loading" ||
              detailState.status === "idle" ? (
                <DemoDetailLoadingState />
              ) : detailState.status === "not_found" ? (
                <DemoNotFoundState />
              ) : detailState.status === "error" ? (
                <DemoErrorState
                  title="Could not load failure preview"
                  message={detailState.message}
                  onRetry={handleRetryDetail}
                />
              ) : (
                <DemoDetailPreview detail={detailState.detail} />
              )}
            </section>
          </div>
        )}
      </div>
    </PublicShell>
  );
}
