import type React from "react";
import Link from "next/link";
import EmptyState1 from "@/components/techa/app-ui/empty-state/EmptyState1";
import EmptyState4 from "@/components/techa/app-ui/empty-state/EmptyState4";
import {
  TButton,
  TCard,
  TSkeleton,
  buttonClass,
} from "@/components/techa/kit";
import { COUNTER_LABELS } from "./format";

const LOADING_SECTIONS = [
  "Failure inbox",
  "Top failing workflows",
  "Recent feed",
] as const;

/** Loading skeletons (Teacha tile/list density) with visible counter labels and section titles. */
export function OverviewLoadingState(): React.ReactElement {
  return (
    <div
      className="flex min-w-0 flex-col gap-4"
      aria-busy="true"
      aria-live="polite"
    >
      <section
        aria-label="Overview counters"
        className="grid min-w-0 gap-px overflow-hidden rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-neutral-900/8 dark:border-neutral-100/14 dark:bg-neutral-100/8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
      >
        {COUNTER_LABELS.map((label) => (
          <div
            key={label}
            className="flex min-w-0 flex-col gap-2 bg-white p-4 dark:bg-neutral-900"
          >
            <span className="text-[12px]/[16px] tracking-wide text-neutral-900/66 uppercase dark:text-neutral-100/66">
              {label}
            </span>
            <TSkeleton className="h-8 w-20 max-w-full" />
            <span className="font-mono text-[10px] text-neutral-900/66 dark:text-neutral-100/66">
              Loading…
            </span>
          </div>
        ))}
      </section>

      {LOADING_SECTIONS.map((title) => (
        <section key={title} aria-label={title} className="min-w-0">
          <TCard>
            <div className="flex min-w-0 flex-col gap-1.5 px-4 py-3.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
                  {title}
                </h2>
                <span className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                  Loading…
                </span>
              </div>
              <p className="text-[13px]/[18px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
                Fetching the workspace overview.
              </p>
              <div className="mt-1 flex min-w-0 flex-col gap-2">
                {Array.from({ length: 3 }, (_, index) => (
                  <div
                    key={index}
                    className="flex min-w-0 flex-wrap items-center gap-2 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8"
                  >
                    <TSkeleton className="h-4 w-24 max-w-full" />
                    <TSkeleton className="h-4 w-32 max-w-full" />
                    <TSkeleton className="h-4 w-16 max-w-full" />
                  </div>
                ))}
              </div>
            </div>
          </TCard>
        </section>
      ))}
    </div>
  );
}

/** Empty workspace guidance shown alongside zero-value counter tiles. */
export function OverviewEmptyState(): React.ReactElement {
  return (
    <EmptyState1
      title="No failures recorded yet"
      description="Connect an n8n instance to start receiving failures. New breaks land in the inbox with a diagnosis, verification result, and a recommended tier. Install the Error Workflow after onboarding to capture failures automatically."
      action={
        <Link href="/app/instances" className={buttonClass("outline", "sm")}>
          Connect an instance
        </Link>
      }
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function OverviewErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState4
      title="Could not load overview"
      description={
        <p className="break-words text-pretty">{message} Retry the request once the API is reachable.</p>
      }
      action={
        <TButton variant="outline" size="sm" onClick={onRetry}>
          Retry
        </TButton>
      }
    />
  );
}
