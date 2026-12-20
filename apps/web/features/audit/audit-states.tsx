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

/** Loading skeleton in the audit events card shape with a visible label. */
export function AuditLoadingState(): React.ReactElement {
  return (
    <Card className="min-w-0" aria-busy="true">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Loading audit events
          </CardTitle>
          <span className="font-mono text-xs text-muted-foreground">
            Loading…
          </span>
        </div>
        <CardDescription className="text-pretty">
          Fetching the tenant audit log newest first.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-3 pt-4">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Skeleton className="h-4 w-28 max-w-full rounded-sm" />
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

/** Empty state shown when the tenant has no audit events yet. */
export function AuditEmptyState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            No audit events yet
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Empty
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Audit events appear here once a failure is captured, diagnosed,
          patched, approved, published, or verified.
        </CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">
        <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-4 text-xs text-pretty text-muted-foreground">
          Every automated decision will be recorded append-only with its hash
          chain. Nothing has been recorded for this workspace yet.
        </p>
      </CardPanel>
    </Card>
  );
}

/** Load-error alert with a plain-language reason and retry action. */
export function AuditErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <Alert variant="error" className="min-w-0">
      <AlertTitle>Could not load audit events</AlertTitle>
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
