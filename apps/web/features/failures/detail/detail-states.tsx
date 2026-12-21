import Link from "next/link";
import type React from "react";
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
import { FAILURES_BACK_PATH } from "./paths";

function SkeletonSectionCard({ label }: { label: string }): React.ReactElement {
  return (
    <Card className="min-w-0 overflow-hidden" aria-hidden="true">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            {label}
          </CardTitle>
          <Skeleton className="h-4 w-14 rounded-sm" />
        </div>
        <Skeleton className="h-3 w-full max-w-72" />
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-2.5 p-4 sm:p-6">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-2/3" />
      </CardPanel>
    </Card>
  );
}

/** Loading skeleton in the detail screen's shape with visible `Loading…` label. */
export function FailureDetailLoadingState(): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4" aria-busy="true">
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle
              render={<h1 />}
              className="text-balance text-xl"
            >
              Loading failure
            </CardTitle>
            <span className="font-mono text-xs text-muted-foreground">
              Loading…
            </span>
          </div>
          <Skeleton className="h-3 w-64 max-w-full rounded-sm" />
        </CardHeader>
        <CardPanel className="pt-0">
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="flex min-w-0 flex-col gap-1.5">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-4 w-full" />
              </div>
            ))}
          </div>
        </CardPanel>
      </Card>
      <SkeletonSectionCard label="Execution timeline" />
      <SkeletonSectionCard label="Diagnosis" />
      <SkeletonSectionCard label="LLM trace" />
      <SkeletonSectionCard label="Patch" />
      <SkeletonSectionCard label="Replay report" />
      <SkeletonSectionCard label="Artifacts" />
    </div>
  );
}

/** Not-found state for unknown or cross-tenant failure ids. */
export function FailureNotFoundState(): React.ReactElement {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h1 />} className="text-balance text-xl">
            Failure not found
          </CardTitle>
          <Badge variant="secondary" size="sm">
            Not found
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          This failure id does not exist or belongs to another workspace. Check
          the id or return to the failure queue.
        </CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">
        <Link
          href={FAILURES_BACK_PATH}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Back to failures
        </Link>
      </CardPanel>
    </Card>
  );
}

/** Error alert with a plain-language reason and retry action. */
export function FailureDetailErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
        Failure detail
      </h1>
      <Alert variant="error" className="min-w-0">
        <AlertTitle>Could not load failure</AlertTitle>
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
    </div>
  );
}

/** Compact empty state shared by detail sections. */
export function SectionEmptyState({
  message,
}: {
  message: string;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5 p-4 sm:p-6">
      <Badge variant="secondary" size="sm">
        Empty
      </Badge>
      <p className="text-pretty text-sm text-muted-foreground">{message}</p>
    </div>
  );
}
