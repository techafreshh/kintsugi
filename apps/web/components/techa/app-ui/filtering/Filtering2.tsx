"use client";

/**
 * filtering-2 — adapted for Kintsugi (source: @techa/app-ui Filtering2).
 * Techa filter panel: status chips, instance/workflow/date fields, reset
 * action, and a live status line.
 */
import type React from "react";
import {
  TButton,
  TCard,
  TInput,
  TSelect,
  toTBadgeVariant,
  TBadge,
} from "@/components/techa/kit";

export interface Filtering2Filters {
  status: string;
  instanceId: string;
  workflowId: string;
  from: string;
  to: string;
}

const ALL_INSTANCES = "__all_instances__";

function hasActiveFilters(filters: Filtering2Filters): boolean {
  return (
    filters.status !== "" ||
    filters.instanceId !== "" ||
    filters.workflowId !== "" ||
    filters.from !== "" ||
    filters.to !== ""
  );
}

export default function Filtering2({
  filters,
  statuses,
  instanceOptions,
  statusCounts,
  onChange,
  onClear,
}: {
  filters: Filtering2Filters;
  statuses: readonly string[];
  instanceOptions: readonly string[];
  statusCounts?: Readonly<Record<string, number>>;
  onChange: (next: Filtering2Filters) => void;
  onClear: () => void;
}): React.ReactElement {
  const activeStatus = filters.status;
  const active = hasActiveFilters(filters);
  const selectValue =
    filters.instanceId === "" ? ALL_INSTANCES : filters.instanceId;

  function toggleStatus(status: string): void {
    onChange({ ...filters, status: activeStatus === status ? "" : status });
  }

  function updateField(
    field: "workflowId" | "from" | "to",
    value: string,
  ): void {
    onChange({ ...filters, [field]: value });
  }

  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <h2 className="text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
          Filter failures
        </h2>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Narrow the queue by status, instance, workflow, or UTC date range.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-4 px-4 py-3.5">
        <div role="group" aria-label="Filter by status" className="flex min-w-0 flex-col gap-2">
          <span className="text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80">
            Status
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {statuses.map((status) => {
              const pressed = activeStatus === status;
              const count = statusCounts?.[status];
              const tone = toTBadgeVariant(
                pressed
                  ? status === "verified" || status === "published"
                    ? "success"
                    : status === "dismissed" || status === "rejected"
                      ? "secondary"
                      : "warning"
                  : "outline",
              );
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={pressed}
                  title={
                    count === undefined
                      ? `Filter by ${status}`
                      : `Filter by ${status} (${count})`
                  }
                  onClick={() => toggleStatus(status)}
                  className="cursor-pointer rounded-[var(--rb-r-xs,4px)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))]"
                >
                  <TBadge
                    variant={tone}
                    className={
                      pressed
                        ? "ring-2 ring-neutral-900/70 ring-offset-1 ring-offset-white dark:ring-neutral-100/70 dark:ring-offset-neutral-900"
                        : ""
                    }
                  >
                    {status}
                  </TBadge>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="failures-instance-filter"
              className="text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80"
            >
              Instance
            </label>
            <TSelect
              id="failures-instance-filter"
              value={selectValue}
              onChange={(event) => {
                const next = event.target.value;
                onChange({
                  ...filters,
                  instanceId: next === ALL_INSTANCES ? "" : next,
                });
              }}
            >
              <option value={ALL_INSTANCES}>All instances</option>
              {instanceOptions.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </TSelect>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="failures-workflow-filter"
              className="text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80"
            >
              Workflow
            </label>
            <TInput
              id="failures-workflow-filter"
              name="workflow"
              type="search"
              autoComplete="off"
              spellCheck={false}
              placeholder="Filter by workflow ID…"
              value={filters.workflowId}
              onChange={(event) => updateField("workflowId", event.target.value)}
              className="min-w-0"
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="failures-from-filter"
              className="text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80"
            >
              From
            </label>
            <TInput
              id="failures-from-filter"
              name="from"
              type="date"
              autoComplete="off"
              max={filters.to === "" ? undefined : filters.to}
              value={filters.from}
              onChange={(event) => updateField("from", event.target.value)}
              className="min-w-0"
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="failures-to-filter"
              className="text-[13px]/[18px] font-normal text-neutral-900/80 dark:text-neutral-100/80"
            >
              To
            </label>
            <TInput
              id="failures-to-filter"
              name="to"
              type="date"
              autoComplete="off"
              min={filters.from === "" ? undefined : filters.from}
              value={filters.to}
              onChange={(event) => updateField("to", event.target.value)}
              className="min-w-0"
            />
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <TButton
            variant="outline"
            size="sm"
            disabled={!active}
            onClick={onClear}
          >
            Clear filters
          </TButton>
          <span
            className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
            aria-live="polite"
          >
            {active
              ? "Filters update the URL so this view can be shared."
              : "No filters applied."}
          </span>
        </div>
      </div>
    </TCard>
  );
}
