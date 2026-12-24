"use client";

import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { hasActiveFailureFilters } from "./filters";
import { statusBadgeVariant } from "./status";
import type { FailureFilters, FailureInstanceOption } from "./types";

const ALL_INSTANCES = "__all_instances__";

export interface FailureFilterPanelProps {
  filters: FailureFilters;
  statuses: readonly string[];
  instanceOptions: readonly FailureInstanceOption[];
  statusCounts?: Readonly<Record<string, number>>;
  onChange: (next: FailureFilters) => void;
  onClear: () => void;
}

/** Status pills plus instance, workflow, and UTC date range filters. */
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
  const selectItems = [
    { label: "All instances", value: ALL_INSTANCES },
    ...instanceOptions.map((option) => ({
      label: option.label,
      value: option.id,
    })),
  ];

  function toggleStatus(status: string): void {
    onChange({
      ...filters,
      status: activeStatus === status ? "" : status,
    });
  }

  function updateField(
    field: "workflowId" | "from" | "to",
    value: string,
  ): void {
    onChange({ ...filters, [field]: value });
  }

  function updateInstance(value: string | null): void {
    onChange({
      ...filters,
      instanceId: value === null || value === ALL_INSTANCES ? "" : value,
    });
  }

  return (
    <Card className="min-w-0">
      <CardHeader className="gap-1.5">
        <CardTitle render={<h2 />} className="text-base">
          Filter failures
        </CardTitle>
        <CardDescription className="text-pretty">
          Narrow the queue by status, instance, workflow, or UTC date range.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-4 pt-0">
        <div
          role="group"
          aria-label="Filter by status"
          className="flex min-w-0 flex-col gap-2"
        >
          <span className="text-xs font-medium text-foreground">Status</span>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {statuses.map((status) => {
              const pressed = activeStatus === status;
              const count = statusCounts?.[status];
              return (
                <Badge
                  key={status}
                  variant={pressed ? statusBadgeVariant(status) : "outline"}
                  size="sm"
                  render={
                    <button
                      type="button"
                      aria-pressed={pressed}
                      title={
                        count === undefined
                          ? `Filter by ${status}`
                          : `Filter by ${status} (${count})`
                      }
                      onClick={() => toggleStatus(status)}
                    />
                  }
                  className={
                    pressed
                      ? "cursor-pointer ring-2 ring-ring ring-offset-1 ring-offset-card"
                      : "cursor-pointer"
                  }
                >
                  {status}
                </Badge>
              );
            })}
          </div>
        </div>

        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="failures-instance-filter"
              className="text-xs font-medium text-foreground"
            >
              Instance
            </label>
            <Select
              value={selectValue}
              items={selectItems}
              onValueChange={updateInstance}
            >
              <SelectTrigger id="failures-instance-filter" className="min-w-0">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {selectItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="failures-workflow-filter"
              className="text-xs font-medium text-foreground"
            >
              Workflow
            </label>
            <Input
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
              className="text-xs font-medium text-foreground"
            >
              From
            </label>
            <Input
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
              className="text-xs font-medium text-foreground"
            >
              To
            </label>
            <Input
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
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!active}
            onClick={onClear}
          >
            Clear filters
          </Button>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {active
              ? "Filters update the URL so this view can be shared."
              : "No filters applied."}
          </span>
        </div>
      </CardPanel>
    </Card>
  );
}
