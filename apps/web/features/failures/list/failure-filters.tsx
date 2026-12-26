"use client";

import type React from "react";
import {
  Badge,
  Button,
  Input,
  Label,
  Panel,
  SelectField,
  badgeVariant,
} from "@/components/techa/reui/kit";
import { hasActiveFailureFilters } from "./filters";
import type { FailureFilters, FailureInstanceOption } from "./types";

export interface FailureFilterPanelProps {
  filters: FailureFilters;
  statuses: readonly string[];
  instanceOptions: readonly FailureInstanceOption[];
  statusCounts?: Readonly<Record<string, number>>;
  onChange: (next: FailureFilters) => void;
  onClear: () => void;
}

const ALL_INSTANCES = "__all_instances__";

/** Status chips plus ReUI instance, workflow, and UTC date filters. */
export function FailureFilterPanel({
  filters,
  statuses,
  instanceOptions,
  statusCounts,
  onChange,
  onClear,
}: FailureFilterPanelProps): React.ReactElement {
  const activeStatus = filters.status;
  const active = hasActiveFailureFilters(filters);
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
    <Panel
      title="Filter failures"
      description="Narrow the queue by status, instance, workflow, or UTC date range."
      contentClassName="flex min-w-0 flex-col gap-4"
    >
      <div
        role="group"
        aria-label="Filter by status"
        className="flex min-w-0 flex-col gap-2"
      >
        <span className="text-sm font-medium">Status</span>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {statuses.map((status) => {
            const pressed = activeStatus === status;
            const count = statusCounts?.[status];
            const tone = badgeVariant(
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
                className="cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <Badge
                  variant={tone}
                  className={
                    pressed
                      ? "ring-foreground/60 ring-2 ring-offset-1 ring-offset-background"
                      : ""
                  }
                >
                  {status}
                </Badge>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="failures-instance-filter" className="text-sm font-medium">
            Instance
          </Label>
          <SelectField
            id="failures-instance-filter"
            value={selectValue}
            options={[
              { value: ALL_INSTANCES, label: "All instances" },
              ...instanceOptions.map((option) => ({
                value: option.id,
                label: option.label,
              })),
            ]}
            onValueChange={(next) => {
              onChange({
                ...filters,
                instanceId: next === ALL_INSTANCES ? "" : next,
              });
            }}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="failures-workflow-filter" className="text-sm font-medium">
            Workflow
          </Label>
          <Input
            id="failures-workflow-filter"
            name="workflow"
            type="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="Filter by workflow ID…"
            value={filters.workflowId}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
              updateField("workflowId", event.target.value)
            }
            className="min-w-0"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="failures-from-filter" className="text-sm font-medium">
            From
          </Label>
          <Input
            id="failures-from-filter"
            name="from"
            type="date"
            autoComplete="off"
            max={filters.to === "" ? undefined : filters.to}
            value={filters.from}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
              updateField("from", event.target.value)
            }
            className="min-w-0"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="failures-to-filter" className="text-sm font-medium">
            To
          </Label>
          <Input
            id="failures-to-filter"
            name="to"
            type="date"
            autoComplete="off"
            min={filters.from === "" ? undefined : filters.from}
            value={filters.to}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
              updateField("to", event.target.value)
            }
            className="min-w-0"
          />
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={!active} onClick={onClear}>
          Clear filters
        </Button>
        <span className="text-muted-foreground text-xs" aria-live="polite">
          {active
            ? "Filters update the URL so this view can be shared."
            : "No filters applied."}
        </span>
      </div>
    </Panel>
  );
}
