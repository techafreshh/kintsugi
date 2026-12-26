import Link from "next/link";
import type React from "react";
import {
  Badge,
  Panel,
  badgeVariant,
} from "@/components/techa/reui/kit";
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
      <Panel
        title="Recent feed"
        description="The ten most recent failures across the selected instances, newest first."
        badge={
          <Badge variant="outline" className="font-mono">
            {formatCount(failures.length)}
          </Badge>
        }
        contentClassName="px-0"
      >
        {failures.length === 0 ? (
          <p className="text-muted-foreground px-(--card-spacing) text-pretty text-sm">
            No failures recorded yet. New breaks from your instances appear here
            with their status and workflow.
          </p>
        ) : (
          <ul className="divide-border flex min-w-0 flex-col divide-y">
            {failures.map((item) => (
              <li key={item.id} className="min-w-0">
                <Link
                  href={failureDetailPath(item.id)}
                  className="hover:bg-muted/40 flex min-w-0 flex-col gap-1.5 px-(--card-spacing) py-3 transition-colors"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge
                      variant={badgeVariant(failureStatusBadgeVariant(item.status))}
                    >
                      {failureStatusLabel(item.status)}
                    </Badge>
                    <span className="cn-font-heading min-w-0 truncate text-sm font-medium">
                      {failureTitle(item)}
                    </span>
                  </div>
                  <p className="text-muted-foreground line-clamp-2 text-pretty text-xs">
                    {item.errorMessage !== null && item.errorMessage.trim() !== ""
                      ? item.errorMessage
                      : "No error message captured."}
                  </p>
                  <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                    <span className="min-w-0 break-words">
                      {instanceLabelById(item.instanceId, instances)}
                    </span>
                    <time
                      dateTime={item.createdAt ?? undefined}
                      className="font-mono tabular-nums"
                    >
                      {formatTimestamp(item.createdAt)}
                    </time>
                    <span translate="no" className="break-all font-mono">
                      {item.id}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </section>
  );
}
