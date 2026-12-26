"use client";

/**
 * settings-form-3 — adapted for Kintsugi (source: @techa/app-ui SettingsForm3).
 * Techa preferences card reused for the read-only effective server limits.
 */
import type React from "react";
import { TBadge, TCard } from "@/components/techa/kit";

export interface SettingsForm3Row {
  label: string;
  value: string;
  detail: string;
}

export default function SettingsForm3({
  rows,
}: {
  rows: readonly SettingsForm3Row[];
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 px-4 py-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Server limits
          </h2>
          <TBadge variant="outline">Read-only</TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Effective limits applied by this server deployment, reported from its
          environment with blank or invalid values falling back to defaults.
        </p>
      </div>
      <div className="px-4 pb-3.5">
        <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
          {rows.map((row) => (
            <div
              key={row.label}
              className="min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8"
            >
              <dt className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                {row.label}
              </dt>
              <dd className="mt-1 font-mono text-[13px]/[18px] tabular-nums break-words text-neutral-900 dark:text-neutral-100">
                {row.value}
              </dd>
              <dd className="mt-0.5 text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
                {row.detail}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </TCard>
  );
}
