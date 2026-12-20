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

/** Loading skeleton sized like the table density, with a visible label. */
export function FailuresLoadingState(): React.ReactElement {
  return (
    <Card className="min-w-0" aria-busy="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Loading failures
          </CardTitle>
          <span className="font-mono text-xs text-muted-foreground">
            Loading…
          </span>
        </div>
        <CardDescription className="text-pretty">
          Fetching failures for this workspace.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-3 pt-0">
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={index}
            className="flex min-w-0 items-center gap-3 border-b border-border/60 pb-3 last:border-b-0 last:pb-0"
          >
            <Skeleton className="h-4 w-32 sm:w-64" />
            <Skeleton className="h-5 w-20 shrink-0 rounded-sm" />
            <Skeleton className="hidden h-4 w-32 sm:block" />
            <Skeleton className="ml-auto hidden h-4 w-28 md:block" />
          </div>
        ))}
      </CardPanel>
    </Card>
  );
}

/** Empty state shown when no fetched failure matches the active filters. */
export function FailuresEmptyState({
  hasActiveFilters,
}: {
  hasActiveFilters: boolean;
}): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            No failures match these filters
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Empty
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          {hasActiveFilters
            ? "Adjust or clear the status, instance, workflow, or date filters to see more failures."
            : "New failures from connected instances appear here as soon as they are reported."}
        </CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">
        <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-4 text-xs text-pretty text-muted-foreground">
          {hasActiveFilters
            ? "Nothing in the current queue matches this combination of filters."
            : "The queue is quiet right now."}
        </p>
      </CardPanel>
    </Card>
  );
}

/** Error alert with the exact contract title and a retry action. */
export function FailuresErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <Alert variant="error" className="min-w-0">
      <AlertTitle>Could not load failures</AlertTitle>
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
