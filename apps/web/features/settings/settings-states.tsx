import type React from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";

/** Loading skeletons shaped like settings cards with a visible `Loading…`. */
export function SettingsLoadingState(): React.ReactElement {
  return (
    <div
      className="grid min-w-0 gap-4 lg:grid-cols-2"
      aria-busy="true"
      aria-live="polite"
    >
      {Array.from({ length: 4 }, (_, index) => (
        <Card key={index} className="min-w-0">
          <CardHeader>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="cn-font-heading text-balance text-base leading-snug font-medium">
                Loading settings
              </h2>
              <span className="text-muted-foreground font-mono text-xs">
                Loading…
              </span>
            </div>
            <p className="text-muted-foreground text-pretty text-sm">
              Fetching workspace identity and effective server limits.
            </p>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function SettingsErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState
      title="Could not load workspace settings"
      description={
        <p className="text-pretty break-words">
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
