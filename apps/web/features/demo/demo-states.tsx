import type React from "react";
import EmptyState1 from "@/components/techa/app-ui/empty-state/EmptyState1";
import EmptyState4 from "@/components/techa/app-ui/empty-state/EmptyState4";
import { TButton, TCard, TSkeleton } from "@/components/techa/kit";

/** Loading skeleton in the demo list shape with a visible `Loading…` label. */
export function DemoLoadingState(): React.ReactElement {
  return (
    <TCard aria-busy="true">
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Loading demo workspace
          </h2>
          <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            Loading…
          </span>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Fetching the seeded demo failures.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-3 p-4">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <TSkeleton className="h-4 w-40 max-w-full" />
              <TSkeleton className="h-4 w-20 max-w-full" />
            </div>
            <TSkeleton className="h-3 w-56 max-w-full" />
            <TSkeleton className="h-3 w-72 max-w-full" />
          </div>
        ))}
      </div>
    </TCard>
  );
}

/** Compact loading skeleton for the selected failure preview. */
export function DemoDetailLoadingState(): React.ReactElement {
  return (
    <TCard aria-busy="true">
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Failure preview
          </h2>
          <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            Loading…
          </span>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Fetching the selected failure detail.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 p-4">
        <TSkeleton className="h-4 w-full" />
        <TSkeleton className="h-4 w-11/12" />
        <TSkeleton className="h-4 w-2/3" />
      </div>
    </TCard>
  );
}

/** Empty fallback card when the demo overview carries no failures. */
export function DemoEmptyState(): React.ReactElement {
  return (
    <EmptyState1
      title="No demo failures yet"
      description="Seeded demo failures appear here once the demo workspace has sample data to preview."
    />
  );
}

/** Not-found state when the public demo data has not been seeded. */
export function DemoNotFoundState(): React.ReactElement {
  return (
    <EmptyState1
      title="Demo data unavailable"
      description="The public demo workspace has not been seeded yet. Run the demo seeder and reload this page to preview sample failures."
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function DemoErrorState({
  message,
  onRetry,
  title = "Could not load demo data",
}: {
  message: string;
  onRetry: () => void;
  title?: string;
}): React.ReactElement {
  return (
    <EmptyState4
      title={title}
      description={
        <p className="text-pretty">
          {message} Retry the request once the API is reachable.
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

