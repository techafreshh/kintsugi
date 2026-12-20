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
          <Card key={index} className="min-w-0">
            <CardHeader className="gap-2">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <Skeleton className="h-4 w-24 max-w-full rounded-sm" />
                <span className="font-mono text-[10px] text-muted-foreground">
                  Loading…
                </span>
              </div>
              <Skeleton className="h-8 w-24 max-w-full rounded-sm" />
              <Skeleton className="h-3 w-32 max-w-full rounded-sm" />
            </CardHeader>
          </Card>
        ))}
      </div>
      <Card className="min-w-0">
        <CardHeader className="gap-1.5 border-b border-border">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle render={<h2 />} className="text-balance text-base">
              Loading weekly report
            </CardTitle>
            <span className="font-mono text-xs text-muted-foreground">
              Loading…
            </span>
          </div>
          <CardDescription className="text-pretty">
            Fetching the server-computed weekly aggregates.
          </CardDescription>
        </CardHeader>
        <CardPanel className="flex min-w-0 flex-col gap-3 pt-4">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border p-3"
            >
              <Skeleton className="h-4 w-28 max-w-full rounded-sm" />
              <Skeleton className="h-4 w-20 max-w-full rounded-sm" />
              <Skeleton className="h-4 w-16 max-w-full rounded-sm" />
            </div>
          ))}
        </CardPanel>
      </Card>
    </div>
  );
}

/** Empty state shown alongside zero-value KPI cards when nothing exists yet. */
export function ReportsEmptyState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            No failures recorded yet
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Empty
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Weekly summaries appear here once failures are captured, diagnosed,
          patched, or replayed. The CSV download always includes a current-week
          zero row.
        </CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">
        <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-4 text-xs text-pretty text-muted-foreground">
          Connect an instance and send a test failure, or install the Error
          Workflow, to populate this report.
        </p>
      </CardPanel>
    </Card>
  );
}

/** Load-error alert with a plain-language reason and retry action. */
export function ReportsErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <Alert variant="error" className="min-w-0">
      <AlertTitle>Could not load weekly report</AlertTitle>
      <AlertDescription>
        <p className="text-pretty">{message}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
          <span className="text-xs text-muted-foreground">
            Retry the request once the API is reachable.
          </span>
        </div>
      </AlertDescription>
    </Alert>
  );
}
