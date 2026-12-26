import type React from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";

/** Loading skeleton in the demo list shape with a visible `Loading…` label. */
export function DemoLoadingState(): React.ReactElement {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="cn-font-heading text-balance text-base leading-snug font-medium">
            Loading demo workspace
          </h2>
          <span className="text-muted-foreground font-mono text-xs">
            Loading…
          </span>
        </div>
        <p className="text-muted-foreground text-pretty text-sm">
          Fetching the seeded demo failures.
        </p>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Skeleton className="h-4 w-40 max-w-full" />
              <Skeleton className="h-4 w-20 max-w-full" />
            </div>
            <Skeleton className="h-3 w-56 max-w-full" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Compact loading skeleton for the selected failure preview. */
export function DemoDetailLoadingState(): React.ReactElement {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="cn-font-heading text-balance text-base leading-snug font-medium">
            Failure preview
          </h2>
          <span className="text-muted-foreground font-mono text-xs">
            Loading…
          </span>
        </div>
        <p className="text-muted-foreground text-pretty text-sm">
          Fetching the selected failure detail.
        </p>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-2.5">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-2/3" />
      </CardContent>
    </Card>
  );
}

/** Empty fallback card when the demo overview carries no failures. */
export function DemoEmptyState(): React.ReactElement {
  return (
    <EmptyState
      title="No demo failures yet"
      description="Seeded demo failures appear here once the demo workspace has sample data to preview."
    />
  );
}

/** Not-found state when the public demo data has not been seeded. */
export function DemoNotFoundState(): React.ReactElement {
  return (
    <EmptyState
      title="Demo data unavailable"
      description="The public demo workspace has not been seeded yet. Run the demo seeder and reload this page to preview sample failures."
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function DemoErrorState({
  message,
  onRetry,
  title = "Could not load demo data",
}: {
  message: string;
  onRetry: () => void;
  title?: string;
}): React.ReactElement {
  return (
    <EmptyState
      title={title}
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
