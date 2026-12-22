import Link from "next/link";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { formatTimestamp } from "@/features/failures/format";
import { failureDetailPath } from "@/features/failures/list/paths";
import {
  failureStatusBadgeVariant,
  failureStatusLabel,
} from "@/features/failures/list/status";
import {
  failureTitle,
  formatCount,
  instanceLabelById,
} from "./format";
import type { OverviewFailureItem, OverviewInstance } from "./types";

/** Recent failures across the selected instances, newest first. */
export function OverviewRecentFeed({
  failures,
  instances,
}: {
  failures: readonly OverviewFailureItem[];
  instances: readonly OverviewInstance[];
}): React.ReactElement {
  return (
    <section aria-label="Recent feed" className="min-w-0">
      <Card className="min-w-0">
        <CardHeader className="gap-1.5 border-b border-border">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle render={<h2 />} className="text-balance text-base">
              Recent feed
            </CardTitle>
            <Badge
              variant="outline"
              size="sm"
              className="font-mono tabular-nums"
            >
              {formatCount(failures.length)}
            </Badge>
          </div>
          <CardDescription className="text-pretty">
            The ten most recent failures across the selected instances, newest
            first.
          </CardDescription>
        </CardHeader>
        <CardPanel className="min-w-0 p-0">
          {failures.length === 0 ? (
            <p className="px-4 py-5 text-sm text-pretty text-muted-foreground">
              No failures recorded yet. New breaks from your instances appear
              here with their status and workflow.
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
                    <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="min-w-0 break-words">
                        {instanceLabelById(item.instanceId, instances)}
                      </span>
                      <time
                        dateTime={item.createdAt ?? undefined}
                        className="font-mono tabular-nums"
                      >
                        {formatTimestamp(item.createdAt)}
                      </time>
                      <span
                        translate="no"
                        className="break-all font-mono"
                      >
                        {item.id}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardPanel>
      </Card>
    </section>
  );
}
