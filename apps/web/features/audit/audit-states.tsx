import type React from "react";
import EmptyState1 from "@/components/techa/app-ui/empty-state/EmptyState1";
import EmptyState4 from "@/components/techa/app-ui/empty-state/EmptyState4";
import { TButton, TCard, TSkeleton } from "@/components/techa/kit";

/** Loading skeleton in the audit events card shape with a visible label. */
export function AuditLoadingState(): React.ReactElement {
  return (
    <TCard aria-busy="true">
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Loading audit events
          </h2>
          <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
            Loading…
          </span>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Fetching the tenant audit log newest first.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-3 p-4">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <TSkeleton className="h-4 w-28 max-w-full" />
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

/** Empty state shown when the tenant has no audit events yet. */
export function AuditEmptyState(): React.ReactElement {
  return (
    <EmptyState1
      title="No audit events yet"
      description="Audit events appear here once a failure is captured, diagnosed, patched, approved, published, or verified. Every automated decision will be recorded append-only with its hash chain. Nothing has been recorded for this workspace yet."
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function AuditErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState4
      title="Could not load audit events"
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
