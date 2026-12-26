import type React from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";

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
          <Card key={index} className="min-w-0 gap-0 overflow-hidden py-0">
            <CardContent className="flex min-w-0 flex-col gap-2 p-4">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <Skeleton className="h-3.5 w-20 max-w-full" />
                {index === 0 ? (
                  <span className="text-muted-foreground font-mono text-[10px]">
                    Loading…
                  </span>
                ) : null}
              </div>
              <Skeleton className="h-7 w-20 max-w-full" />
              <Skeleton className="h-3 w-28 max-w-full" />
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="cn-font-heading text-balance text-base leading-snug font-medium">
              Loading WorkflowBench v0
            </h2>
            <span className="text-muted-foreground font-mono text-xs">
              Loading…
            </span>
          </div>
          <p className="text-muted-foreground text-pretty text-sm">
            Reading the committed golden-set snapshot.
          </p>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-3">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className="border-border flex min-w-0 flex-wrap items-center gap-2 rounded-lg border p-3"
            >
              <Skeleton className="h-4 w-32 max-w-full" />
              <Skeleton className="h-4 w-16 max-w-full" />
              <Skeleton className="h-4 w-20 max-w-full" />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

/** Empty state when the snapshot contains no benchmark metrics yet. */
export function BenchEmptyState(): React.ReactElement {
  return (
    <EmptyState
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
    <EmptyState
      title="Could not load WorkflowBench data"
      description={
        <p className="text-pretty">
          {message} Retry once the snapshot is reachable.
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
