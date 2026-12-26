import type React from "react";
import EmptyState4 from "@/components/techa/app-ui/empty-state/EmptyState4";
import { TButton, TCard, TSkeleton } from "@/components/techa/kit";

/** Loading skeletons shaped like settings cards with a visible `Loading…`. */
export function SettingsLoadingState(): React.ReactElement {
  return (
    <div
      className="grid min-w-0 gap-4 lg:grid-cols-2"
      aria-busy="true"
      aria-live="polite"
    >
      {Array.from({ length: 4 }, (_, index) => (
        <TCard key={index} className="min-w-0">
          <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
                Loading settings
              </h2>
              <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                Loading…
              </span>
            </div>
            <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
              Fetching workspace identity and effective server limits.
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-3 px-4 py-3.5">
            <TSkeleton className="h-4 w-full" />
            <TSkeleton className="h-4 w-5/6" />
            <TSkeleton className="h-4 w-2/3" />
          </div>
        </TCard>
      ))}
    </div>
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function SettingsErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState4
      title="Could not load workspace settings"
      description={
        <p className="text-pretty break-words">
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
