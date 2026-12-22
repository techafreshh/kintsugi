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

/** Loading skeleton in the approvals card shape with a visible label. */
export function ApprovalsLoadingState(): React.ReactElement {
  return (
    <Card className="min-w-0" aria-busy="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Loading approvals
          </CardTitle>
          <span className="font-mono text-xs text-muted-foreground">
            Loading…
          </span>
        </div>
        <CardDescription className="text-pretty">
          Fetching patches awaiting a human decision.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-3 pt-0">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Skeleton className="h-5 w-24 rounded-sm" />
              <Skeleton className="h-5 w-16 rounded-sm" />
              <Skeleton className="h-5 w-24 rounded-sm" />
            </div>
            <Skeleton className="h-4 w-56 max-w-full" />
            <Skeleton className="h-3 w-40 max-w-full" />
            <Skeleton className="h-20 w-full rounded-lg" />
            <Skeleton className="h-16 w-full rounded-lg" />
            <div className="flex min-w-0 flex-wrap gap-2">
              <Skeleton className="h-8 w-full rounded-lg sm:w-32" />
              <Skeleton className="h-8 w-full rounded-lg sm:w-24" />
            </div>
          </div>
        ))}
      </CardPanel>
    </Card>
  );
}

/** Empty state shown when no patch is awaiting a decision or published. */
export function ApprovalsEmptyState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            No patches awaiting approval
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Empty
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Patches appear here once a replay passes and the patch is ready for a
          human decision. Published patches stay visible so they can be rolled
          back.
        </CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">
        <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-4 text-xs text-pretty text-muted-foreground">
          Nothing is waiting on your approval right now.
        </p>
      </CardPanel>
    </Card>
  );
}

/** Load-error alert with a plain-language reason and retry action. */
export function ApprovalsErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <Alert variant="error" className="min-w-0">
      <AlertTitle>Could not load approvals</AlertTitle>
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
