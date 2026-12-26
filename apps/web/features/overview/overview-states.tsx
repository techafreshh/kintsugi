import type React from "react";
import {
  Button,
  ButtonLink,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Skeleton,
} from "@/components/techa/reui/kit";
import { COUNTER_LABELS } from "./format";

const LOADING_SECTIONS = [
  "Failure inbox",
  "Top failing workflows",
  "Recent feed",
] as const;

/** Loading skeletons in the ReUI Dashboard1 tile/panel density. */
export function OverviewLoadingState(): React.ReactElement {
  return (
    <div
      className="flex min-w-0 flex-col gap-4"
      aria-busy="true"
      aria-live="polite"
    >
      <section
        aria-label="Overview counters"
        className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
      >
        {COUNTER_LABELS.map((label) => (
          <Card key={label} className="gap-0 overflow-hidden py-0">
            <CardContent className="flex min-w-0 flex-col gap-2 p-4">
              <span className="text-muted-foreground text-xs font-medium">
                {label}
              </span>
              <Skeleton className="h-8 w-20 max-w-full" />
              <span className="text-muted-foreground font-mono text-[10px]">
                Loading…
              </span>
            </CardContent>
          </Card>
        ))}
      </section>

      {LOADING_SECTIONS.map((title) => (
        <section key={title} aria-label={title} className="min-w-0">
          <Card>
            <CardHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h2 className="cn-font-heading min-w-0 text-base leading-snug font-medium">
                  {title}
                </h2>
                <span className="text-muted-foreground font-mono text-xs">
                  Loading…
                </span>
              </div>
              <p className="text-muted-foreground text-pretty text-sm">
                Fetching the workspace overview.
              </p>
            </CardHeader>
            <CardContent className="flex min-w-0 flex-col gap-2">
              {Array.from({ length: 3 }, (_, index) => (
                <div
                  key={index}
                  className="border-border flex min-w-0 flex-wrap items-center gap-2 rounded-lg border p-3"
                >
                  <Skeleton className="h-4 w-24 max-w-full" />
                  <Skeleton className="h-4 w-32 max-w-full" />
                  <Skeleton className="h-4 w-16 max-w-full" />
                </div>
              ))}
            </CardContent>
          </Card>
        </section>
      ))}
    </div>
  );
}

/** Empty workspace guidance shown alongside zero-value counter tiles. */
export function OverviewEmptyState(): React.ReactElement {
  return (
    <EmptyState
      title="No failures recorded yet"
      description="Connect an n8n instance to start receiving failures. New breaks land in the inbox with a diagnosis, verification result, and a recommended tier. Install the Error Workflow after onboarding to capture failures automatically."
      action={
        <ButtonLink href="/app/instances" variant="outline" size="sm">
          Connect an instance
        </ButtonLink>
      }
    />
  );
}

/** Load-error surface with a plain-language reason and retry action. */
export function OverviewErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.ReactElement {
  return (
    <EmptyState
      title="Could not load overview"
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
