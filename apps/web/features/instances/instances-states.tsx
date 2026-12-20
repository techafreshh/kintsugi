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

/** Loading skeleton in the instances card shape with a visible label. */
export function InstancesLoadingState(): React.ReactElement {
  return (
    <Card className="min-w-0" aria-busy="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Loading instances
          </CardTitle>
          <span className="font-mono text-xs text-muted-foreground">
            Loading…
          </span>
        </div>
        <CardDescription className="text-pretty">
          Fetching connected n8n instances and their health.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-3 pt-0">
        {Array.from({ length: 2 }, (_, index) => (
          <div
            key={index}
            className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Skeleton className="h-5 w-16 rounded-sm" />
              <Skeleton className="h-5 w-20 rounded-sm" />
              <Skeleton className="h-5 w-24 rounded-sm" />
            </div>
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="h-3 w-64 max-w-full" />
            <div className="flex min-w-0 flex-wrap gap-2">
              <Skeleton className="h-8 w-full rounded-lg sm:w-28" />
              <Skeleton className="h-8 w-full rounded-lg sm:w-28" />
            </div>
          </div>
        ))}
      </CardPanel>
    </Card>
  );
}

/** Empty state shown when the tenant has not connected an instance yet. */
export function InstancesEmptyState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            No instances connected
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Empty
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Connect an n8n instance with its base URL and API key, then install
          the Error Workflow it generates so failures reach Kintsugi.
        </CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">
        <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-4 text-xs text-pretty text-muted-foreground">
          Use Add instance to onboard your first n8n instance. Its hook URL and
          secret are shown once after connecting.
        </p>
      </CardPanel>
    </Card>
  );
}

/** Load-error alert with a plain-language reason and retry action. */
export function InstancesErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <Alert variant="error" className="min-w-0">
      <AlertTitle>Could not load instances</AlertTitle>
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
