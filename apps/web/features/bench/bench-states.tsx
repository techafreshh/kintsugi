import type React from "react";
import EmptyState1 from "@/components/techa/app-ui/empty-state/EmptyState1";
import EmptyState4 from "@/components/techa/app-ui/empty-state/EmptyState4";
import { TButton, TCard, TSkeleton } from "@/components/techa/kit";

/** Loading skeleton for the KPI cards and leaderboard table. */
export function BenchLoadingState(): React.ReactElement {
  return (
    <div
      className="flex min-w-0 flex-col gap-4"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <TCard key={index} className="min-w-0">
            <div className="flex min-w-0 flex-col gap-2 p-4">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <TSkeleton className="h-3.5 w-20 max-w-full" />
                {index === 0 ? (
                  <span className="font-mono text-[10px] text-neutral-900/66 dark:text-neutral-100/66">
                    Loading…
                  </span>
                ) : null}
              </div>
              <TSkeleton className="h-7 w-20 max-w-full" />
              <TSkeleton className="h-3 w-28 max-w-full" />
            </div>
          </TCard>
        ))}
      </div>
      <TCard>
        <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
              Loading WorkflowBench v0
            </h2>
            <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              Loading…
            </span>
          </div>
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            Reading the committed golden-set snapshot.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-3 p-4">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className="flex min-w-0 flex-wrap items-center gap-2 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8"
            >
              <TSkeleton className="h-4 w-32 max-w-full" />
              <TSkeleton className="h-4 w-16 max-w-full" />
              <TSkeleton className="h-4 w-20 max-w-full" />
            </div>
          ))}
        </div>
      </TCard>
    </div>
  );
}

/** Empty state when the snapshot contains no benchmark metrics yet. */
export function BenchEmptyState(): React.ReactElement {
  return (
    <EmptyState1
      title="No WorkflowBench results yet"
      description="Run npm run bench to produce the first result. The page reads the committed JSON snapshot at /bench-v0.json."
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function BenchErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState4
      title="Could not load WorkflowBench data"
      description={
        <p className="text-pretty">
          {message} Retry once the snapshot is reachable.
        </p>
      }
      action={
        <TButton variant="outline" size="sm" onClick={onRetry}>
          Retry
        </TButton>
      }
    />
  );
}
