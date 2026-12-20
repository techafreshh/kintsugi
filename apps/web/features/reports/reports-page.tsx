"use client";

import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  fetchWeeklyCsv,
  fetchWeeklyReport,
  WEEKLY_CSV_FILENAME,
} from "./client";
import { ReportsLoadingState, ReportsEmptyState, ReportsErrorState } from "./reports-states";
import { ReportsSummaryCards } from "./reports-summary-cards";
import { TopWorkflowsTable, WeeklyBreakdownTable } from "./reports-tables";
import type { ReportsLoadState } from "./types";

function saveCsv(csv: string): boolean {
  try {
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = WEEKLY_CSV_FILENAME;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * `/app/reports` client screen: loads the server-computed weekly report,
 * renders the aggregate KPI cards and weekly/workflow tables, and offers a
 * CSV download button that stays visible and disabled while loading.
 */
export function ReportsPage(): React.ReactElement {
  const [state, setState] = useState<ReportsLoadState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const aliveRef = useRef(true);
  const downloadingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setDownloadError(null);
    setState({ status: "loading" });
    void fetchWeeklyReport().then((result) => {
      if (requestRef.current !== requestId) return;
      if (result.ok) {
        setState({ status: "ready", report: result.report });
        return;
      }
      setState({ status: "error", message: result.message });
    });
    return () => {
      if (requestRef.current === requestId) requestRef.current += 1;
    };
  }, [reloadKey]);

  const handleRetry = useCallback((): void => {
    setReloadKey((value) => value + 1);
  }, []);

  const handleDownloadCsv = useCallback(async (): Promise<void> => {
    if (state.status !== "ready" || downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloading(true);
    setDownloadError(null);
    const result = await fetchWeeklyCsv();
    if (!aliveRef.current) {
      downloadingRef.current = false;
      return;
    }
    downloadingRef.current = false;
    setDownloading(false);
    if (!result.ok) {
      setDownloadError(result.message);
      return;
    }
    if (!saveCsv(result.csv)) {
      setDownloadError(
        "Could not save the CSV file. Check your browser download settings and try again.",
      );
    }
  }, [state.status]);

  const downloadHint =
    state.status === "loading"
      ? "Loading report…"
      : state.status === "error"
        ? "Report data unavailable."
        : downloading
          ? "Preparing CSV…"
          : "Downloads the weekly buckets as a CSV file.";

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Reports
          </h1>
          {state.status === "ready" && state.report.week !== "" ? (
            <Badge
              variant="outline"
              size="sm"
              translate="no"
              className="font-mono tabular-nums"
            >
              {state.report.week}
            </Badge>
          ) : null}
        </div>
        <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
          Weekly reliability summary computed on the server: failure totals, fix
          rate, MTTR, top recurring workflows, and replay accuracy for this
          workspace.
        </p>
      </header>

      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Button
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
          disabled={state.status !== "ready" || downloading}
          loading={downloading}
          onClick={() => {
            void handleDownloadCsv();
          }}
        >
          Download CSV
        </Button>
        <span
          aria-live="polite"
          className="text-xs text-pretty text-muted-foreground"
        >
          {downloadHint}
        </span>
      </div>

      {downloadError !== null ? (
        <Alert variant="error" className="min-w-0">
          <AlertTitle>Could not download CSV</AlertTitle>
          <AlertDescription>
            <p className="break-words text-pretty">{downloadError}</p>
          </AlertDescription>
        </Alert>
      ) : null}

      {state.status === "loading" ? (
        <ReportsLoadingState />
      ) : state.status === "error" ? (
        <ReportsErrorState message={state.message} onRetry={handleRetry} />
      ) : (
        <>
          <ReportsSummaryCards report={state.report} />
          {state.report.failures === 0 && state.report.replayTotal === 0 ? (
            <ReportsEmptyState />
          ) : null}
          <TopWorkflowsTable workflows={state.report.topWorkflows} />
          <WeeklyBreakdownTable weeks={state.report.weeks} />
        </>
      )}
    </div>
  );
}
