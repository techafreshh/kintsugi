"use client";

import type React from "react";
import { useState } from "react";
import {
  TBadge,
  TCard,
  toTBadgeVariant,
} from "@/components/techa/kit";
import { formatTimestamp } from "@/features/failures/format";
import { statusBadgeVariant, statusLabel } from "@/features/failures/list/status";
import { riskBadgeVariant, riskLabel } from "./format";
import { PatchDiffBody } from "./patch-diff";
import type { FailureDetailPatch } from "./types";

/**
 * Patch card (Teacha `Tabs` pattern): one tab per patch, risk/status badges,
 * and a side-by-side before/after diff table (falling back to allowlisted ops).
 */
export function PatchCard({
  patches,
}: {
  patches: readonly FailureDetailPatch[];
}): React.ReactElement {
  const defaultPatch =
    patches.length > 0 ? patches[patches.length - 1] : null;
  const [activeId, setActiveId] = useState<string | null>(
    defaultPatch?.id ?? null,
  );
  const activePatch =
    patches.find((patch) => patch.id === activeId) ?? defaultPatch;

  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Patch
          </h2>
          <TBadge variant="outline" className="font-mono">
            {patches.length} patches
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Minimal allowlisted change with its risk label and exact before/after
          diff.
        </p>
      </div>

      {patches.length === 0 || activePatch === null ? (
        <div className="flex flex-col items-start gap-1.5 p-4">
          <TBadge variant="secondary">Empty</TBadge>
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            No patch has been planned yet. A patch appears once diagnosis and
            planning produce an allowlisted fix.
          </p>
        </div>
      ) : (
        <>
          <div
            role="tablist"
            aria-label="Patches"
            className="flex max-w-full items-center gap-1 overflow-x-auto border-b border-neutral-900/8 px-4 py-2 dark:border-neutral-100/8"
          >
            {patches.map((patch, index) => (
              <button
                key={patch.id}
                type="button"
                role="tab"
                aria-selected={activePatch.id === patch.id}
                onClick={() => setActiveId(patch.id)}
                className={`h-8 shrink-0 cursor-pointer rounded-[var(--rb-r-sm,6px)] px-3 text-[14px]/[16px] font-[450] transition-colors duration-[120ms] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] ${
                  activePatch.id === patch.id
                    ? "bg-neutral-900/9 text-neutral-900 dark:bg-neutral-100/9 dark:text-neutral-100"
                    : "text-neutral-900/66 hover:bg-neutral-900/5 hover:text-neutral-900 dark:text-neutral-100/66 dark:hover:bg-neutral-100/5 dark:hover:text-neutral-100"
                }`}
              >
                Patch {index + 1}
              </button>
            ))}
          </div>
          <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <TBadge
                variant="outline"
                className="max-w-full break-all font-mono whitespace-normal"
              >
                {activePatch.id}
              </TBadge>
              <TBadge
                variant={toTBadgeVariant(statusBadgeVariant(activePatch.status))}
                className="font-mono"
              >
                {statusLabel(activePatch.status)}
              </TBadge>
              <span className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                Risk
              </span>
              <TBadge
                variant={toTBadgeVariant(riskBadgeVariant(activePatch.riskLevel))}
                className="font-mono"
              >
                {riskLabel(activePatch.riskLevel)}
              </TBadge>
            </div>
            <p className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900/66 dark:text-neutral-100/66">
              Created{" "}
              <time dateTime={activePatch.createdAt ?? undefined}>
                {formatTimestamp(activePatch.createdAt)}
              </time>
            </p>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="text-[14px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
                  Side-by-side diff
                </h3>
                <TBadge variant="outline" className="font-mono">
                  {activePatch.diff.changed.length +
                    activePatch.diff.added.length +
                    activePatch.diff.removed.length}{" "}
                  changes
                </TBadge>
              </div>
              <PatchDiffBody diff={activePatch.diff} ops={activePatch.ops} />
            </div>
          </div>
        </>
      )}
    </TCard>
  );
}
