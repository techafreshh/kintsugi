import type React from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";

/** Loading skeleton in the instances card shape with a visible label. */
export function InstancesLoadingState(): React.ReactElement {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="cn-font-heading text-base leading-snug font-medium">
            Loading instances
          </h2>
          <span className="text-muted-foreground font-mono text-xs">
            Loading…
          </span>
        </div>
        <p className="text-muted-foreground text-pretty text-sm">
          Fetching connected n8n instances and their health.
        </p>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {Array.from({ length: 2 }, (_, index) => (
          <div
            key={index}
            className="border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-5 w-20" />
              <Skeleton className="h-5 w-24" />
            </div>
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="h-3 w-64 max-w-full" />
            <div className="flex min-w-0 flex-wrap gap-2">
              <Skeleton className="h-8 w-full sm:w-28" />
              <Skeleton className="h-8 w-full sm:w-28" />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Empty state shown when the tenant has not connected an instance yet. */
export function InstancesEmptyState(): React.ReactElement {
  return (
    <EmptyState
      title="No instances connected"
      description="Connect an n8n instance with its base URL and API key, then install the Error Workflow it generates so failures reach Kintsugi. Use Add instance to onboard your first n8n instance. Its hook URL and secret are shown once after connecting."
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function InstancesErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState
      title="Could not load instances"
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
