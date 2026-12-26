import type React from "react";
import EmptyState1 from "@/components/techa/app-ui/empty-state/EmptyState1";
import EmptyState4 from "@/components/techa/app-ui/empty-state/EmptyState4";
import { TButton, TCard, TSkeleton } from "@/components/techa/kit";

/** Loading skeleton in the instances card shape with a visible label. */
export function InstancesLoadingState(): React.ReactElement {
  return (
    <TCard aria-busy="true">
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Loading instances
          </h2>
          <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            Loading…
          </span>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Fetching connected n8n instances and their health.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-3 p-4">
        {Array.from({ length: 2 }, (_, index) => (
          <div
            key={index}
            className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <TSkeleton className="h-5 w-16" />
              <TSkeleton className="h-5 w-20" />
              <TSkeleton className="h-5 w-24" />
            </div>
            <TSkeleton className="h-4 w-48 max-w-full" />
            <TSkeleton className="h-3 w-64 max-w-full" />
            <div className="flex min-w-0 flex-wrap gap-2">
              <TSkeleton className="h-8 w-full sm:w-28" />
              <TSkeleton className="h-8 w-full sm:w-28" />
            </div>
          </div>
        ))}
      </div>
    </TCard>
  );
}

/** Empty state shown when the tenant has not connected an instance yet. */
export function InstancesEmptyState(): React.ReactElement {
  return (
    <EmptyState1
      title="No instances connected"
      description="Connect an n8n instance with its base URL and API key, then install the Error Workflow it generates so failures reach Kintsugi. Use Add instance to onboard your first n8n instance. Its hook URL and secret are shown once after connecting."
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function InstancesErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState4
      title="Could not load instances"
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
