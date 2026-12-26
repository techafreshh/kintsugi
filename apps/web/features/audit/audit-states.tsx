import type React from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";

/** Loading skeleton in the audit events card shape with a visible label. */
export function AuditLoadingState(): React.ReactElement {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="cn-font-heading text-balance text-base leading-snug font-medium">
            Loading audit events
          </h2>
          <span className="text-muted-foreground font-mono text-xs">
            Loading…
          </span>
        </div>
        <p className="text-muted-foreground text-pretty text-sm">
          Fetching the tenant audit log newest first.
        </p>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Skeleton className="h-4 w-28 max-w-full" />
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

/** Empty state shown when the tenant has no audit events yet. */
export function AuditEmptyState(): React.ReactElement {
  return (
    <EmptyState
      title="No audit events yet"
      description="Audit events appear here once a failure is captured, diagnosed, patched, approved, published, or verified. Every automated decision will be recorded append-only with its hash chain. Nothing has been recorded for this workspace yet."
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function AuditErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState
      title="Could not load audit events"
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
