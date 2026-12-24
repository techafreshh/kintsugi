import Link from "next/link";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { formatTimestamp } from "@/features/failures/format";
import {
  FAILURES_APP_PATH,
  failureDetailPath,
} from "@/features/failures/list/paths";
import {
  failureStatusBadgeVariant,
  failureStatusLabel,
} from "@/features/failures/list/status";
import { failureTitle, instanceLabelById } from "./format";
import type { OverviewFailureItem, OverviewInstance } from "./types";

/** Data-driven failure inbox: actionable failures with detail links. */
export function OverviewInbox({
  failures,
  instances,
}: {
  failures: readonly OverviewFailureItem[];
  instances: readonly OverviewInstance[];
}): React.ReactElement {
  return (
    <section aria-label="Failure inbox" className="min-w-0">
      <Card className="min-w-0">
        <CardHeader className="gap-1.5 border-b border-border">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle render={<h2 />} className="text-balance text-base">
              Failure inbox
            </CardTitle>
            <Badge
              variant={failures.length === 0 ? "secondary" : "warning"}
              size="sm"
              className="font-mono tabular-nums"
            >
              {failures.length === 0
                ? "Empty"
                : `${failures.length} waiting`}
            </Badge>
          </div>
          <CardDescription className="text-pretty">
            Failures awaiting a human decision: approvals, patched fixes,
            diagnoses, and failed runs.
          </CardDescription>
        </CardHeader>
        <CardPanel className="min-w-0 p-0">
          {failures.length === 0 ? (
            <p className="px-4 py-5 text-sm text-pretty text-muted-foreground">
              No failures waiting. New breaks from your instances land here with
              a diagnosis, verification result, and a recommended tier.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {failures.map((item) => (
                <li key={item.id} className="min-w-0">
                  <Link
                    href={failureDetailPath(item.id)}
                    className="block min-w-0 px-4 py-3 outline-none transition-colors motion-safe:duration-150 hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge
                        variant={failureStatusBadgeVariant(item.status)}
                        size="sm"
                      >
                        {failureStatusLabel(item.status)}
                      </Badge>
                      <span className="min-w-0 break-words text-sm font-medium text-foreground">
                        {failureTitle(item)}
                      </span>
                    </div>
                    <p className="mt-1 break-words text-sm text-pretty text-muted-foreground">
                      {item.errorMessage !== null &&
                      item.errorMessage.trim() !== ""
                        ? item.errorMessage
                        : "No error message captured."}
                    </p>
                    <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
                      <span className="min-w-0 break-words">
                        {instanceLabelById(item.instanceId, instances)}
                      </span>
                      {item.workflowId !== null &&
                      item.workflowId.trim() !== "" ? (
                        <span translate="no" className="break-all">
                          {item.workflowId}
                        </span>
                      ) : null}
                      <time
                        dateTime={item.createdAt ?? undefined}
                        className="tabular-nums"
                      >
                        {formatTimestamp(item.createdAt)}
                      </time>
                      <span translate="no" className="break-all">
                        {item.id}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardPanel>
        <CardFooter className="border-t border-border p-3">
          <Link
            href={FAILURES_APP_PATH}
            className="rounded-sm text-xs font-medium text-foreground underline-offset-4 outline-none transition-colors motion-safe:duration-150 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
          >
            Open failures
          </Link>
        </CardFooter>
      </Card>
    </section>
  );
}
