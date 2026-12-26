import Link from "next/link";
import type React from "react";
import {
  Badge,
  ButtonLink,
  Panel,
  badgeVariant,
} from "@/components/techa/reui/kit";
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

/** Data-driven failure inbox (ReUI Dashboard1 list panel) with detail links. */
export function OverviewInbox({
  failures,
  instances,
}: {
  failures: readonly OverviewFailureItem[];
  instances: readonly OverviewInstance[];
}): React.ReactElement {
  return (
    <section aria-label="Failure inbox" className="min-w-0">
      <Panel
        title="Failure inbox"
        description="Failures awaiting a human decision: approvals, patched fixes, diagnoses, and failed runs."
        badge={
          <Badge variant={failures.length === 0 ? "secondary" : "warning-light"}>
            {failures.length === 0 ? "Empty" : `${failures.length} waiting`}
          </Badge>
        }
        footer={
          <ButtonLink href={FAILURES_APP_PATH} variant="outline" size="sm">
            Open failures
          </ButtonLink>
        }
        contentClassName="px-0"
      >
        {failures.length === 0 ? (
          <p className="text-muted-foreground px-(--card-spacing) text-pretty text-sm">
            No failures waiting. New breaks from your instances land here with a
            diagnosis, verification result, and a recommended tier.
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
                  <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
                    <span className="min-w-0 break-words">
                      {instanceLabelById(item.instanceId, instances)}
                    </span>
                    {item.workflowId !== null && item.workflowId.trim() !== "" ? (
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
      </Panel>
    </section>
  );
}
