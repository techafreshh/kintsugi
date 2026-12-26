import type React from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";

/** Loading skeleton sized like the table density, with a visible label. */
export function FailuresLoadingState(): React.ReactElement {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="cn-font-heading text-base leading-snug font-medium">
            Loading failures
          </h2>
          <span className="text-muted-foreground font-mono text-xs">
            Loading…
          </span>
        </div>
        <p className="text-muted-foreground text-pretty text-sm">
          Fetching failures for this workspace.
        </p>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={index}
            className="border-border flex min-w-0 items-center gap-3 border-b pb-3 last:border-b-0 last:pb-0"
          >
            <Skeleton className="h-4 w-32 sm:w-64" />
            <Skeleton className="h-5 w-20 shrink-0" />
            <Skeleton className="hidden h-4 w-32 sm:block" />
            <Skeleton className="ml-auto hidden h-4 w-28 md:block" />
          </div>
        ))}
      </CardContent>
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
    <EmptyState
      title="No failures match these filters"
      description={
        hasActiveFilters
          ? "Adjust or clear the status, instance, workflow, or date filters to see more failures. Nothing in the current queue matches this combination of filters."
          : "New failures from connected instances appear here as soon as they are reported. The queue is quiet right now."
      }
    />
  );
}

/** Error surface with the exact contract title and a retry action. */
export function FailuresErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState
      title="Could not load failures"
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
