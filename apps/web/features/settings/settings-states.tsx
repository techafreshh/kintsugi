import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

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
          <CardHeader className="gap-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <CardTitle render={<h2 />} className="text-balance text-base">
                Loading settings
              </CardTitle>
              <span className="font-mono text-xs text-muted-foreground">
                Loading…
              </span>
            </div>
            <CardDescription className="text-pretty">
              Fetching workspace identity and effective server limits.
            </CardDescription>
          </CardHeader>
          <CardPanel className="flex min-w-0 flex-col gap-3 pt-0">
            <Skeleton className="h-4 w-full rounded-sm" />
            <Skeleton className="h-4 w-5/6 rounded-sm" />
            <Skeleton className="h-4 w-2/3 rounded-sm" />
          </CardPanel>
        </Card>
      ))}
    </div>
  );
}

/** Load-error alert with a plain-language reason and retry action. */
export function SettingsErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <Alert variant="error" className="min-w-0">
      <AlertTitle>Could not load workspace settings</AlertTitle>
      <AlertDescription>
        <p className="break-words text-pretty">{message}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
          <span className="text-xs text-pretty text-muted-foreground">
            Retry the request once the API is reachable.
          </span>
        </div>
      </AlertDescription>
    </Alert>
  );
}
