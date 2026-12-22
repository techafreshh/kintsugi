"use client";

import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { instanceLabel } from "./format";
import type { OverviewInstance } from "./types";

const ALL_INSTANCES = "__all_instances__";

export interface InstanceSwitcherProps {
  instances: readonly OverviewInstance[];
  value: string;
  loading: boolean;
  onValueChange: (instanceId: string) => void;
}

/** Labeled instance picker; disabled with a visible reason while loading. */
export function InstanceSwitcher({
  instances,
  value,
  loading,
  onValueChange,
}: InstanceSwitcherProps): React.ReactElement {
  const items = [
    { label: "All instances", value: ALL_INSTANCES },
    ...instances.map((instance) => ({
      label: instanceLabel(instance),
      value: instance.id,
    })),
  ];
  const selectedValue = value === "" ? ALL_INSTANCES : value;
  const selectedLabel =
    value === "" ? "All instances" : items.find((item) => item.value === value)?.label ?? value;
  const hint = loading
    ? "Loading…"
    : value === ""
      ? "Showing every connected instance."
      : `Filtered to ${selectedLabel}.`;
  const countLabel =
    instances.length === 1 ? "1 instance" : `${instances.length} instances`;

  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-56">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <label
          htmlFor="overview-instance-switcher"
          className="text-xs font-medium text-foreground"
        >
          Instance switcher
        </label>
        <Badge
          variant="outline"
          size="sm"
          className="font-mono tabular-nums"
        >
          {countLabel}
        </Badge>
      </div>
      <Select
        value={selectedValue}
        items={items}
        disabled={loading}
        onValueChange={(next: string | null) => {
          onValueChange(
            next === null || next === ALL_INSTANCES ? "" : next,
          );
        }}
      >
        <SelectTrigger
          id="overview-instance-switcher"
          className="min-w-0 w-full"
          aria-describedby="overview-instance-switcher-hint"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <span
        id="overview-instance-switcher-hint"
        aria-live="polite"
        className="text-xs text-pretty text-muted-foreground"
      >
        {hint}
      </span>
    </div>
  );
}
