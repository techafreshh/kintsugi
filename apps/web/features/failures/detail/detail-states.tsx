import type React from "react";
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";
import { FAILURES_BACK_PATH } from "./paths";

function SkeletonSectionCard({ label }: { label: string }): React.ReactElement {
  return (
    <Card aria-hidden="true">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="cn-font-heading min-w-0 text-base leading-snug font-medium">
            {label}
          </h2>
          <Skeleton className="h-4 w-14" />
        </div>
        <Skeleton className="h-3 w-full max-w-72" />
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-2.5">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-2/3" />
      </CardContent>
    </Card>
  );
}

/** Loading skeleton in the detail screen's shape with visible `Loading…` label. */
export function FailureDetailLoadingState(): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4" aria-busy="true">
      <Card>
        <CardContent className="flex min-w-0 flex-col gap-2 p-4 sm:p-6">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="cn-font-heading text-balance text-xl font-semibold tracking-tight">
              Loading failure
            </h1>
            <span className="text-muted-foreground font-mono text-xs">
              Loading…
            </span>
          </div>
          <Skeleton className="h-3 w-64 max-w-full" />
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="flex min-w-0 flex-col gap-1.5">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-4 w-full" />
              </div>
            ))}
          </div>
        </CardContent>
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
    <EmptyState
      title="Failure not found"
      description="This failure id does not exist or belongs to another workspace. Check the id or return to the failure queue."
      action={
        <ButtonLink href={FAILURES_BACK_PATH} variant="outline" size="sm">
          Back to failures
        </ButtonLink>
      }
    />
  );
}

/** Error surface with a plain-language reason and retry action. */
export function FailureDetailErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 className="cn-font-heading text-balance text-2xl font-semibold tracking-tight">
        Failure detail
      </h1>
      <EmptyState
        title="Could not load failure"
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
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <Badge variant="secondary">Empty</Badge>
      <p className="text-muted-foreground text-pretty text-sm">{message}</p>
    </div>
  );
}
