import type React from "react";
import EmptyState1 from "@/components/techa/app-ui/empty-state/EmptyState1";
import EmptyState4 from "@/components/techa/app-ui/empty-state/EmptyState4";
import { TButton, TCard, TSkeleton } from "@/components/techa/kit";

/** Loading skeleton sized like the table density, with a visible label. */
export function FailuresLoadingState(): React.ReactElement {
  return (
    <TCard aria-busy="true">
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Loading failures
          </h2>
          <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            Loading…
          </span>
        </div>
        <p className="text-[13px]/[18px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
          Fetching failures for this workspace.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-3 px-4 py-3.5">
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={index}
            className="flex min-w-0 items-center gap-3 border-b border-neutral-900/8 pb-3 last:border-b-0 last:pb-0 dark:border-neutral-100/8"
          >
            <TSkeleton className="h-4 w-32 sm:w-64" />
            <TSkeleton className="h-5 w-20 shrink-0" />
            <TSkeleton className="hidden h-4 w-32 sm:block" />
            <TSkeleton className="ml-auto hidden h-4 w-28 md:block" />
          </div>
        ))}
      </div>
    </TCard>
  );
}

/** Empty state shown when no fetched failure matches the active filters. */
export function FailuresEmptyState({
  hasActiveFilters,
}: {
  hasActiveFilters: boolean;
}): React.ReactElement {
  return (
    <EmptyState1
      title="No failures match these filters"
      description={
        hasActiveFilters
          ? "Adjust or clear the status, instance, workflow, or date filters to see more failures. Nothing in the current queue matches this combination of filters."
          : "New failures from connected instances appear here as soon as they are reported. The queue is quiet right now."
      }
    />
  );
}

/** Error surface with the exact contract title and a retry action. */
export function FailuresErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState4
      title="Could not load failures"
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
