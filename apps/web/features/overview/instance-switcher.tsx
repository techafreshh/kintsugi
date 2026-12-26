"use client";

import type React from "react";
import { TBadge, TSelect } from "@/components/techa/kit";
import { instanceLabel } from "./format";
import type { OverviewInstance } from "./types";

const ALL_INSTANCES = "__all_instances__";

export interface InstanceSwitcherProps {
  instances: readonly OverviewInstance[];
  value: string;
  loading: boolean;
  onValueChange: (instanceId: string) => void;
}

/** Labeled instance picker (Teacha select styling); disabled with a visible reason while loading. */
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
    value === ""
      ? "All instances"
      : items.find((item) => item.value === value)?.label ?? value;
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
          className="text-[12px]/[16px] font-[450] text-neutral-900 dark:text-neutral-100"
        >
          Instance switcher
        </label>
        <TBadge variant="outline" className="font-mono">
          {countLabel}
        </TBadge>
      </div>
      <TSelect
        id="overview-instance-switcher"
        value={selectedValue}
        disabled={loading}
        aria-describedby="overview-instance-switcher-hint"
        onChange={(event) => {
          const next = event.target.value;
          onValueChange(next === ALL_INSTANCES ? "" : next);
        }}
      >
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </TSelect>
      <span
        id="overview-instance-switcher-hint"
        aria-live="polite"
        className="text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66"
      >
        {hint}
      </span>
    </div>
  );
}
