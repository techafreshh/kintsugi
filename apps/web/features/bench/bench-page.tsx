"use client";

import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PublicShell } from "@/components/public-shell";
import { TBadge } from "@/components/techa/kit";
import { BenchCasesTable } from "./bench-cases";
import { BenchLeaderboard } from "./bench-leaderboard";
import { BenchMethodology } from "./bench-methodology";
import {
  BenchEmptyState,
  BenchErrorState,
  BenchLoadingState,
} from "./bench-states";
import { BenchSummaryCards } from "./bench-summary-cards";
import { fetchBenchReport } from "./client";
import { isEmptyBenchReport } from "./parse";
import type { BenchLoadState } from "./types";

/**
 * Public `/bench` client screen (issue #117): renders the always-present
 * WorkflowBench v0 header and methodology, then swaps the data region between
 * loading, empty, error, and ready states from the committed snapshot.
 */
export function BenchPage(): React.ReactElement {
  const [state, setState] = useState<BenchLoadState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);

  useEffect(() => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setState({ status: "loading" });
    void fetchBenchReport().then((result) => {
      if (requestRef.current !== requestId) return;
      if (result.ok) {
        setState({ status: "ready", report: result.report });
        return;
      }
      setState({ status: "error", message: result.message });
    });
    return () => {
      if (requestRef.current === requestId) {
        requestRef.current += 1;
      }
    };
  }, [reloadKey]);

  const handleRetry = useCallback((): void => {
    setReloadKey((value) => value + 1);
  }, []);

  return (
    <PublicShell>
      <div className="flex min-w-0 flex-col gap-5">
        <header className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]">
              WorkflowBench v0
            </h1>
            <TBadge variant="outline" className="font-mono">
              Public benchmark
            </TBadge>
          </div>
          <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
            Public leaderboard for the Kintsugi repair pipeline over the
            versioned golden set: repair success, safety, model cost, and run
            latency. Reproducible from the repository with one command and no
            live model calls.
          </p>
        </header>

        <section
          aria-label="WorkflowBench v0 results"
          className="flex min-w-0 flex-col gap-4"
        >
          {state.status === "loading" ? (
            <BenchLoadingState />
          ) : state.status === "error" ? (
            <BenchErrorState message={state.message} onRetry={handleRetry} />
          ) : isEmptyBenchReport(state.report) ? (
            <BenchEmptyState />
          ) : (
            <>
              <BenchSummaryCards report={state.report} />
              <BenchLeaderboard
                entries={state.report.leaderboard}
                datasetVersion={state.report.datasetVersion}
                threshold={state.report.threshold}
                totalCases={state.report.totalCases}
              />
              <BenchCasesTable cases={state.report.cases} />
            </>
          )}
        </section>

        <BenchMethodology />
      </div>
    </PublicShell>
  );
}
