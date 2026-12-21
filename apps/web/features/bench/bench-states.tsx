import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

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
          <Card key={index} className="min-w-0">
            <CardHeader className="gap-2">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <Skeleton className="h-3.5 w-20 max-w-full rounded-sm" />
                {index === 0 ? (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    Loading…
                  </span>
                ) : null}
              </div>
              <Skeleton className="h-7 w-20 max-w-full rounded-sm" />
              <Skeleton className="h-3 w-28 max-w-full rounded-sm" />
            </CardHeader>
          </Card>
        ))}
      </div>
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="gap-1.5 border-b border-border">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle render={<h2 />} className="text-balance text-base">
              Loading WorkflowBench v0
            </CardTitle>
            <span className="font-mono text-xs text-muted-foreground">
              Loading…
            </span>
          </div>
          <CardDescription className="text-pretty">
            Reading the committed golden-set snapshot.
          </CardDescription>
        </CardHeader>
        <CardPanel className="flex min-w-0 flex-col gap-3 pt-4">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border p-3"
            >
              <Skeleton className="h-4 w-32 max-w-full rounded-sm" />
              <Skeleton className="h-4 w-16 max-w-full rounded-sm" />
              <Skeleton className="h-4 w-20 max-w-full rounded-sm" />
            </div>
          ))}
        </CardPanel>
      </Card>
    </div>
  );
}

/** Empty state when the snapshot contains no benchmark metrics yet. */
export function BenchEmptyState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            No WorkflowBench results yet
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Empty
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Run npm run bench to produce the first result. The page reads the
          committed JSON snapshot at /bench-v0.json.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

/** Load-error alert with a plain-language reason and retry action. */
export function BenchErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <Alert variant="error" className="min-w-0">
      <AlertTitle>Could not load WorkflowBench data</AlertTitle>
      <AlertDescription>
        <p className="text-pretty">{message}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
          <span className="text-xs text-muted-foreground">
            Retry once the snapshot is reachable.
          </span>
        </div>
      </AlertDescription>
    </Alert>
  );
}
