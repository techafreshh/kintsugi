"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type React from "react";
import { buttonVariants } from "@/components/ui/button";
import { APPROVALS_PATH } from "@/features/approvals/actions";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { fetchFailures } from "./client";
import { FailureFilterPanel } from "./failure-filters";
import {
  FailuresEmptyState,
  FailuresErrorState,
  FailuresLoadingState,
} from "./failure-states";
import {
  buildFailureSearchParams,
  collectInstanceOptions,
  EMPTY_FAILURE_FILTERS,
  filterFailures,
  hasActiveFailureFilters,
  parseFailureFilters,
} from "./filters";
import { FailuresTable } from "./failures-table";
import { FAILURES_APP_PATH } from "./paths";
import {
  collectFailureStatuses,
  countFailuresByStatus,
} from "./status";
import type { FailureFilters, FailureListItem } from "./types";

const NO_FAILURES: readonly FailureListItem[] = [];

type FailuresLoadState =
  | { status: "loading" }
  | { status: "ready"; failures: FailureListItem[] }
  | { status: "error"; message: string };

function FailuresListScreen(): React.ReactElement {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const searchKey = searchParams.toString();
  const [filters, setFilters] = useState<FailureFilters>(() =>
    parseFailureFilters(new URLSearchParams(searchKey)),
  );
  const [state, setState] = useState<FailuresLoadState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);

  useEffect(() => {
    setFilters(parseFailureFilters(new URLSearchParams(searchKey)));
  }, [searchKey]);

  useEffect(() => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setState({ status: "loading" });
    void fetchFailures().then((result) => {
      if (requestRef.current !== requestId) return;
      if (result.ok) {
        setState({ status: "ready", failures: result.failures });
        return;
      }
      setState({ status: "error", message: result.message });
    });
    return () => {
      if (requestRef.current === requestId) requestRef.current += 1;
    };
  }, [reloadKey]);

  const updateFilters = useCallback(
    (next: FailureFilters): void => {
      setFilters(next);
      const query = buildFailureSearchParams(next).toString();
      const basePath = pathname !== null && pathname !== "" ? pathname : FAILURES_APP_PATH;
      router.replace(query === "" ? basePath : `${basePath}?${query}`, {
        scroll: false,
      });
    },
    [pathname, router],
  );

  const handleClear = useCallback((): void => {
    updateFilters({ ...EMPTY_FAILURE_FILTERS });
  }, [updateFilters]);

  const handleRetry = useCallback((): void => {
    setReloadKey((value) => value + 1);
  }, []);

  const allFailures = state.status === "ready" ? state.failures : NO_FAILURES;
  const statuses = useMemo(() => collectFailureStatuses(allFailures), [allFailures]);
  const statusCounts = useMemo(
    () => countFailuresByStatus(allFailures),
    [allFailures],
  );
  const instanceOptions = useMemo(() => {
    const options = collectInstanceOptions(allFailures);
    const current = filters.instanceId.trim();
    if (current !== "" && !options.some((option) => option.id === current)) {
      return [{ id: current, label: current }, ...options].sort(
        (left, right) => {
          const byLabel = left.label.localeCompare(right.label);
          return byLabel !== 0 ? byLabel : left.id.localeCompare(right.id);
        },
      );
    }
    return options;
  }, [allFailures, filters.instanceId]);
  const visibleFailures = useMemo(
    () => filterFailures(allFailures, filters),
    [allFailures, filters],
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Failures
          </h1>
          <Link
            href={APPROVALS_PATH}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Approvals queue
          </Link>
        </div>
        <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
          Scan failures across connected n8n instances, filter the queue, and
          open a failure to review its diagnosis, patch, and verification.
        </p>
      </header>

      {state.status === "loading" ? (
        <FailuresLoadingState />
      ) : state.status === "error" ? (
        <FailuresErrorState message={state.message} onRetry={handleRetry} />
      ) : (
        <>
          <FailureFilterPanel
            filters={filters}
            statuses={statuses}
            instanceOptions={instanceOptions}
            statusCounts={statusCounts}
            onChange={updateFilters}
            onClear={handleClear}
          />
          {visibleFailures.length === 0 ? (
            <FailuresEmptyState
              hasActiveFilters={hasActiveFailureFilters(filters)}
            />
          ) : (
            <FailuresTable
              failures={visibleFailures}
              totalCount={allFailures.length}
            />
          )}
        </>
      )}
    </div>
  );
}

/**
 * `/failures` and `/app/failures` feature screen: fetches tenant failures
 * once, applies status/instance/workflow/date filters client-side, syncs
 * active filters into the URL, and renders loading/empty/error states.
 */
export function FailuresListPage(): React.ReactElement {
  return (
    <Suspense fallback={<FailuresLoadingState />}>
      <FailuresListScreen />
    </Suspense>
  );
}
