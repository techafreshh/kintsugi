import type React from "react";
import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { COUNTER_LABELS } from "./format";

const LOADING_SECTIONS = [
  "Failure inbox",
  "Top failing workflows",
  "Recent feed",
] as const;

/** Loading skeletons with visible counter labels and section titles. */
export function OverviewLoadingState(): React.ReactElement {
  return (
    <div
      className="flex min-w-0 flex-col gap-4"
      aria-busy="true"
      aria-live="polite"
    >
      <section
        aria-label="Overview counters"
        className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
      >
        {COUNTER_LABELS.map((label) => (
          <Card key={label} className="min-w-0">
            <CardHeader className="gap-2 p-4">
              <CardDescription className="text-xs uppercase tracking-wide">
                {label}
              </CardDescription>
              <Skeleton className="h-8 w-20 max-w-full rounded-sm" />
              <span className="font-mono text-[10px] text-muted-foreground">
                Loading…
              </span>
            </CardHeader>
          </Card>
        ))}
      </section>

      {LOADING_SECTIONS.map((title) => (
        <section key={title} aria-label={title} className="min-w-0">
          <Card className="min-w-0">
            <CardHeader className="gap-1.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <CardTitle render={<h2 />} className="text-balance text-base">
                  {title}
                </CardTitle>
                <span className="font-mono text-xs text-muted-foreground">
                  Loading…
                </span>
              </div>
              <CardDescription className="text-pretty">
                Fetching the workspace overview.
              </CardDescription>
            </CardHeader>
            <CardPanel className="flex min-w-0 flex-col gap-3 pt-0">
              {Array.from({ length: 3 }, (_, index) => (
                <div
                  key={index}
                  className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border p-3"
                >
                  <Skeleton className="h-4 w-24 max-w-full rounded-sm" />
                  <Skeleton className="h-4 w-32 max-w-full rounded-sm" />
                  <Skeleton className="h-4 w-16 max-w-full rounded-sm" />
                </div>
              ))}
            </CardPanel>
          </Card>
        </section>
      ))}
    </div>
  );
}

/** Empty workspace guidance shown alongside zero-value counter cards. */
export function OverviewEmptyState(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            No failures recorded yet
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Empty
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Connect an n8n instance to start receiving failures. New breaks land
          in the inbox with a diagnosis, verification result, and a recommended
          tier.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-wrap items-center gap-2 pt-0">
        <Link
          href="/app/instances"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Connect an instance
        </Link>
        <span className="text-xs text-pretty text-muted-foreground">
          Install the Error Workflow after onboarding to capture failures
          automatically.
        </span>
      </CardPanel>
    </Card>
  );
}

/** Load-error alert with a plain-language reason and retry action. */
export function OverviewErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <Alert variant="error" className="min-w-0">
      <AlertTitle>Could not load overview</AlertTitle>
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
