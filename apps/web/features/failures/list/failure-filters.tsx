"use client";

import type React from "react";
import Filtering2 from "@/components/techa/app-ui/filtering/Filtering2";
import { hasActiveFailureFilters } from "./filters";
import type { FailureFilters } from "./types";

export interface FailureFilterPanelProps {
  filters: FailureFilters;
  statuses: readonly string[];
  instanceOptions: readonly string[];
  statusCounts?: Readonly<Record<string, number>>;
  onChange: (next: FailureFilters) => void;
  onClear: () => void;
}

/** Status pills plus instance, workflow, and UTC date range filters (Teacha `Filtering2`). */
export function FailureFilterPanel({
  filters,
  statuses,
  instanceOptions,
  statusCounts,
  onChange,
  onClear,
}: FailureFilterPanelProps): React.ReactElement {
  // Keep the exported helper referenced for callers/tests that mirror the
  // feature's own active-filter rule.
  void hasActiveFailureFilters;
  return (
    <Filtering2
      filters={filters}
      statuses={statuses}
      instanceOptions={instanceOptions}
      statusCounts={statusCounts}
      onChange={onChange}
      onClear={onClear}
    />
  );
}
