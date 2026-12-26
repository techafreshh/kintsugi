import Link from "next/link";
import type React from "react";
import EmptyState1 from "@/components/techa/app-ui/empty-state/EmptyState1";
import EmptyState4 from "@/components/techa/app-ui/empty-state/EmptyState4";
import {
  TButton,
  TBadge,
  TCard,
  TSkeleton,
  buttonClass,
} from "@/components/techa/kit";
import { FAILURES_BACK_PATH } from "./paths";

function SkeletonSectionCard({ label }: { label: string }): React.ReactElement {
  return (
    <TCard aria-hidden="true">
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            {label}
          </h2>
          <TSkeleton className="h-4 w-14" />
        </div>
        <TSkeleton className="h-3 w-full max-w-72" />
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 p-4 sm:p-6">
        <TSkeleton className="h-4 w-full" />
        <TSkeleton className="h-4 w-11/12" />
        <TSkeleton className="h-4 w-2/3" />
      </div>
    </TCard>
  );
}

/** Loading skeleton in the detail screen's shape with visible `Loading…` label. */
export function FailureDetailLoadingState(): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4" aria-busy="true">
      <TCard>
        <div className="flex min-w-0 flex-col gap-2 p-4 sm:p-6">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-balance text-[20px]/[26px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
              Loading failure
            </h1>
            <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              Loading…
            </span>
          </div>
          <TSkeleton className="h-3 w-64 max-w-full" />
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="flex min-w-0 flex-col gap-1.5">
                <TSkeleton className="h-3 w-16" />
                <TSkeleton className="h-4 w-full" />
              </div>
            ))}
          </div>
        </div>
      </TCard>
      <SkeletonSectionCard label="Execution timeline" />
      <SkeletonSectionCard label="Diagnosis" />
      <SkeletonSectionCard label="LLM trace" />
      <SkeletonSectionCard label="Patch" />
      <SkeletonSectionCard label="Replay report" />
      <SkeletonSectionCard label="Artifacts" />
    </div>
  );
}

/** Not-found state for unknown or cross-tenant failure ids. */
export function FailureNotFoundState(): React.ReactElement {
  return (
    <EmptyState1
      title="Failure not found"
      description="This failure id does not exist or belongs to another workspace. Check the id or return to the failure queue."
      action={
        <Link href={FAILURES_BACK_PATH} className={buttonClass("outline", "sm")}>
          Back to failures
        </Link>
      }
    />
  );
}

/** Error surface with a plain-language reason and retry action. */
export function FailureDetailErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]">
        Failure detail
      </h1>
      <EmptyState4
        title="Could not load failure"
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
    </div>
  );
}

/** Compact empty state shared by detail sections. */
export function SectionEmptyState({
  message,
}: {
  message: string;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5 p-4 sm:p-6">
      <TBadge variant="secondary">Empty</TBadge>
      <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
        {message}
      </p>
    </div>
  );
}
