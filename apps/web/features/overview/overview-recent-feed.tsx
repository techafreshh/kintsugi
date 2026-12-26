import type React from "react";
import ActivityFeed from "@/components/techa/app-ui/list/List3";
import { TBadge, toTBadgeVariant } from "@/components/techa/kit";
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

/** Recent failures across the selected instances, newest first (Teacha `List3`). */
export function OverviewRecentFeed({
  failures,
  instances,
}: {
  failures: readonly OverviewFailureItem[];
  instances: readonly OverviewInstance[];
}): React.ReactElement {
  const rows = failures.map((item) => ({
    id: item.id,
    href: failureDetailPath(item.id),
    leading: (
      <TBadge variant={toTBadgeVariant(failureStatusBadgeVariant(item.status))}>
        {failureStatusLabel(item.status)}
      </TBadge>
    ),
    title: failureTitle(item),
    description:
      item.errorMessage !== null && item.errorMessage.trim() !== ""
        ? item.errorMessage
        : "No error message captured.",
    meta: (
      <>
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
      </>
    ),
  }));

  return (
    <section aria-label="Recent feed" className="min-w-0">
      <ActivityFeed
        title="Recent feed"
        description="The ten most recent failures across the selected instances, newest first."
        badge={
          <TBadge variant="outline" className="font-mono">
            {formatCount(failures.length)}
          </TBadge>
        }
        rows={rows}
        emptyText="No failures recorded yet. New breaks from your instances appear here with their status and workflow."
      />
    </section>
  );
}
