import type React from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";

/** Loading skeleton in the approvals card shape with a visible label. */
export function ApprovalsLoadingState(): React.ReactElement {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="cn-font-heading text-base leading-snug font-medium">
            Loading approvals
          </h2>
          <span className="text-muted-foreground font-mono text-xs">
            Loading…
          </span>
        </div>
        <p className="text-muted-foreground text-pretty text-sm">
          Fetching patches awaiting a human decision.
        </p>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-5 w-24" />
            </div>
            <Skeleton className="h-4 w-56 max-w-full" />
            <Skeleton className="h-3 w-40 max-w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-16 w-full" />
            <div className="flex min-w-0 flex-wrap gap-2">
              <Skeleton className="h-8 w-full sm:w-32" />
              <Skeleton className="h-8 w-full sm:w-24" />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Empty state shown when no patch is awaiting a decision or published. */
export function ApprovalsEmptyState(): React.ReactElement {
  return (
    <EmptyState
      title="No patches awaiting approval"
      description="Patches appear here once a replay passes and the patch is ready for a human decision. Published patches stay visible so they can be rolled back. Nothing is waiting on your approval right now."
    />
  );
}

/** Error surface with a plain-language reason and retry action. */
export function ApprovalsErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState
      title="Could not load approvals"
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
