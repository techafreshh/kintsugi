import Link from "next/link";
import type React from "react";
import InboxList from "@/components/techa/app-ui/list/List8";
import { TBadge, toTBadgeVariant } from "@/components/techa/kit";
import { formatTimestamp } from "@/features/failures/format";
import {
  FAILURES_APP_PATH,
  failureDetailPath,
} from "@/features/failures/list/paths";
import {
  failureStatusBadgeVariant,
  failureStatusLabel,
} from "@/features/failures/list/status";
import { failureTitle } from "./format";
import type { OverviewFailureItem } from "./types";

/** Data-driven failure inbox (Teacha `List8`): actionable failures with detail links. */
export function OverviewInbox({
  failures,
}: {
  failures: readonly OverviewFailureItem[];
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
    preview:
      item.errorMessage !== null && item.errorMessage.trim() !== ""
        ? item.errorMessage
        : "No error message captured.",
    meta: (
      <>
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
      </>
    ),
  }));

  return (
    <section aria-label="Failure inbox" className="min-w-0">
      <InboxList
        title="Failure inbox"
        description="Failures awaiting a human decision: approvals, patched fixes, diagnoses, and failed runs."
        badge={
          <TBadge variant={failures.length === 0 ? "secondary" : "warning"}>
            {failures.length === 0 ? "Empty" : `${failures.length} waiting`}
          </TBadge>
        }
        rows={rows}
        emptyText="No failures waiting. New breaks from your instances land here with a diagnosis, verification result, and a recommended tier."
        footer={
          <Link
            href={FAILURES_APP_PATH}
            className="rounded-[var(--rb-r-sm,6px)] text-[13px]/[18px] font-[450] text-neutral-900 underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:text-neutral-100"
          >
            Open failures
          </Link>
        }
      />
    </section>
  );
}
