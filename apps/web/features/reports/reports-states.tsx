import type React from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";

/** Loading skeleton cards + table shape with a visible `Loading…` label. */
export function ReportsLoadingState(): React.ReactElement {
  return (
    <div
      className="flex min-w-0 flex-col gap-4"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Card key={index} className="min-w-0 gap-0 overflow-hidden py-0">
            <CardContent className="flex min-w-0 flex-col gap-2 p-4">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <Skeleton className="h-4 w-24 max-w-full" />
                <span className="text-muted-foreground font-mono text-[10px]">
                  Loading…
                </span>
              </div>
              <Skeleton className="h-8 w-24 max-w-full" />
              <Skeleton className="h-3 w-32 max-w-full" />
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="cn-font-heading text-balance text-base leading-snug font-medium">
              Loading weekly report
            </h2>
            <span className="text-muted-foreground font-mono text-xs">
              Loading…
            </span>
          </div>
          <p className="text-muted-foreground text-pretty text-sm">
            Fetching the server-computed weekly aggregates.
          </p>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-3">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className="border-border flex min-w-0 flex-wrap items-center gap-2 rounded-lg border p-3"
            >
              <Skeleton className="h-4 w-28 max-w-full" />
              <Skeleton className="h-4 w-20 max-w-full" />
              <Skeleton className="h-4 w-16 max-w-full" />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

/** Empty state shown alongside zero-value KPI cards when nothing exists yet. */
export function ReportsEmptyState(): React.ReactElement {
  return (
    <EmptyState
      title="No failures recorded yet"
      description="Weekly summaries appear here once failures are captured, diagnosed, patched, or replayed. The CSV download always includes a current-week zero row. Connect an instance and send a test failure, or install the Error Workflow, to populate this report."
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function ReportsErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState
      title="Could not load weekly report"
      description={
        <p className="text-pretty">
          {message} Retry the request once the API is reachable.
        </p>
      }
      action={
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      }
    />
  );
}
