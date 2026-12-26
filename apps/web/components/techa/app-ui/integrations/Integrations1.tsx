"use client";

/**
 * integrations-1 — adapted for Kintsugi (source: @techa/app-ui Integrations1).
 * Techa integrations screen header: heading, count badge, add action, and
 * description with the screen content slot below.
 */
import type React from "react";
import { TBadge, TButton } from "@/components/techa/kit";

export default function Integrations1({
  countLabel,
  description,
  addLabel,
  onAdd,
  children,
}: {
  countLabel: string | null;
  description: string;
  addLabel: string;
  onAdd: () => void;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]">
              Instances
            </h1>
            {countLabel !== null ? (
              <TBadge variant="outline" className="font-mono">
                {countLabel}
              </TBadge>
            ) : null}
          </div>
          <TButton className="w-full sm:w-auto" onClick={onAdd}>
            {addLabel}
          </TButton>
        </div>
        <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
          {description}
        </p>
      </header>
      {children}
    </div>
  );
}
