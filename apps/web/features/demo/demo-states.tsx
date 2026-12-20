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

/** Loading skeleton in the demo list shape with a visible `Loading…` label. */
export function DemoLoadingState(): React.ReactElement {
  return (
    <Card className="min-w-0" aria-busy="true">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Loading demo workspace
          </CardTitle>
          <span className="font-mono text-xs text-muted-foreground">
            Loading…
          </span>
        </div>
        <CardDescription className="text-pretty">
          Fetching the seeded demo failures.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-3 pt-4">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Skeleton className="h-4 w-40 max-w-full rounded-sm" />
              <Skeleton className="h-4 w-20 max-w-full rounded-sm" />
            </div>
            <Skeleton className="h-3 w-56 max-w-full rounded-sm" />
            <Skeleton className="h-3 w-72 max-w-full rounded-sm" />
          </div>
        ))}
      </CardPanel>
    </Card>
  );
}

/** Compact loading skeleton for the selected failure preview. */
export function DemoDetailLoadingState(): React.ReactElement {
  return (
    <Card className="min-w-0" aria-busy="true">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Failure preview
          </CardTitle>
          <span className="font-mono text-xs text-muted-foreground">
            Loading…
          </span>
        </div>
        <CardDescription className="text-pretty">
          Fetching the selected failure detail.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-2.5 pt-4">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-2/3" />
      </CardPanel>
    </Card>
  );
}

/** Empty fallback card when the demo overview carries no failures. */
export function DemoEmptyState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            No demo failures yet
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Empty
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Seeded demo failures appear here once the demo workspace has sample
          data to preview.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

/** Not-found state when the public demo data has not been seeded. */
export function DemoNotFoundState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Demo data unavailable
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Not found
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          The public demo workspace has not been seeded yet. Run the demo seeder
          and reload this page to preview sample failures.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

/** Load-error alert with a plain-language reason and retry action. */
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
    <Alert variant="error" className="min-w-0">
      <AlertTitle>{title}</AlertTitle>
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
