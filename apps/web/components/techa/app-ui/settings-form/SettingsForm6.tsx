"use client";

/**
 * settings-form-6 — adapted for Kintsugi (source: @techa/app-ui SettingsForm6).
 * Techa workspace-controls card reused for the fixed approval-only policy.
 */
import type React from "react";
import { TBadge, TCard } from "@/components/techa/kit";

export interface SettingsForm6Rule {
  name: string;
  summary: string;
}

export default function SettingsForm6({
  rules,
}: {
  rules: readonly SettingsForm6Rule[];
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 px-4 py-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Repair policy
          </h2>
          <TBadge variant="outline">Approval-only</TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Approval-only repair policy for this workspace. Unattended publishing
          and promotion are out of scope.
        </p>
      </div>
      <div className="px-4 pb-3.5">
        <ul className="flex min-w-0 flex-col gap-2">
          {rules.map((rule) => (
            <li
              key={rule.name}
              className="flex min-w-0 flex-col gap-1 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <TBadge variant="outline">{rule.name}</TBadge>
              </div>
              <p className="text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
                {rule.summary}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </TCard>
  );
}
