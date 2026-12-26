"use client";

import type React from "react";
import {
  Badge,
  Label,
  SelectField,
} from "@/components/techa/reui/kit";
import { instanceLabel } from "./format";
import type { OverviewInstance } from "./types";

const ALL_INSTANCES = "__all_instances__";

export interface InstanceSwitcherProps {
  instances: readonly OverviewInstance[];
  value: string;
  loading: boolean;
  onValueChange: (instanceId: string) => void;
}

/** ReUI Select instance picker; disabled with a visible reason while loading. */
export function InstanceSwitcher({
  instances,
  value,
  loading,
  onValueChange,
}: InstanceSwitcherProps): React.ReactElement {
  const options = [
    { label: "All instances", value: ALL_INSTANCES },
    ...instances.map((instance) => ({
      label: instanceLabel(instance),
      value: instance.id,
    })),
  ];
  const selectedValue = value === "" ? ALL_INSTANCES : value;
  const selectedLabel =
    value === ""
      ? "All instances"
      : options.find((item) => item.value === value)?.label ?? value;
  const hint = loading
    ? "Loading…"
    : value === ""
      ? "Showing every connected instance."
      : `Filtered to ${selectedLabel}.`;
  const countLabel =
    instances.length === 1 ? "1 instance" : `${instances.length} instances`;

  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-60">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <Label
          htmlFor="overview-instance-switcher"
          className="text-xs font-medium"
        >
          Instance switcher
        </Label>
        <Badge variant="outline" className="font-mono">
          {countLabel}
        </Badge>
      </div>
      <SelectField
        id="overview-instance-switcher"
        value={selectedValue}
        disabled={loading}
        aria-describedby="overview-instance-switcher-hint"
        options={options}
        onValueChange={(next) => {
          onValueChange(next === ALL_INSTANCES ? "" : next);
        }}
      />
      <span
        id="overview-instance-switcher-hint"
        aria-live="polite"
        className="text-muted-foreground text-pretty text-xs"
      >
        {hint}
      </span>
    </div>
  );
}
