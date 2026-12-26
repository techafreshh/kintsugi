"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type React from "react";
import DataTable1 from "@/components/techa/app-ui/data-table/DataTable1";
import { TBadge, toTBadgeVariant } from "@/components/techa/kit";
import { emptyValue, formatTimestamp } from "../format";
import { failureDetailPath } from "./paths";
import { failureStatusBadgeVariant, failureStatusLabel } from "./status";
import type { FailureListItem } from "./types";

/**
 * Failure queue table (Teacha `DataTable1`). Rows navigate to their failure
 * detail; the shared table wrapper owns horizontal scrolling on narrow screens.
 */
export function FailuresTable({
  failures,
  totalCount,
}: {
  failures: readonly FailureListItem[];
  totalCount: number;
}): React.ReactElement {
  const router = useRouter();

  function handleRowClick(
    event: React.MouseEvent<HTMLTableRowElement>,
    href: string,
  ): void {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("a, button, input, select, textarea, label") !== null
    ) {
      return;
    }
    router.push(href);
  }

  const countLabel =
    totalCount === failures.length
      ? `${failures.length} shown`
      : `${failures.length} of ${totalCount}`;

  const rows = failures.map((failure) => {
    const href = failureDetailPath(failure.id);
    return {
      key: failure.id,
      className: "cursor-pointer",
      onClick: (event: React.MouseEvent<HTMLTableRowElement>) =>
        handleRowClick(event, href),
      cells: [
        <Link
          key="id"
          href={href}
          title={failure.id}
          className="block max-w-[8.5rem] truncate rounded-[var(--rb-r-sm,6px)] font-mono text-[12px]/[16px] text-neutral-900 underline-offset-4 outline-none transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:text-neutral-100 sm:max-w-[16rem]"
        >
          {failure.id}
        </Link>,
        <div key="status" className="flex min-w-0 flex-wrap items-center gap-1.5">
          <TBadge variant={toTBadgeVariant(failureStatusBadgeVariant(failure.status))}>
            {failureStatusLabel(failure.status)}
          </TBadge>
          {failure.priorFailureId !== null &&
          failure.priorFailureId !== undefined ? (
            <TBadge variant="secondary">Recurrence</TBadge>
          ) : null}
          {failure.rollbackProposed === true ? (
            <TBadge variant="warning">Rollback proposed</TBadge>
          ) : null}
        </div>,
        <span
          key="workflow"
          className="block max-w-[10rem] truncate font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
          title={emptyValue(failure.workflowId)}
        >
          {emptyValue(failure.workflowId)}
        </span>,
        <span
          key="instance"
          className="block max-w-[10rem] truncate font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
          title={emptyValue(failure.instanceId)}
        >
          {emptyValue(failure.instanceId)}
        </span>,
        <time
          key="created"
          dateTime={failure.createdAt ?? undefined}
          className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900/66 dark:text-neutral-100/66"
        >
          {formatTimestamp(failure.createdAt)}
        </time>,
      ],
    };
  });

  return (
    <DataTable1
      title="Failure queue"
      description="Select a row to open its failure detail."
      badge={
        <TBadge variant="outline" className="font-mono">
          {countLabel}
        </TBadge>
      }
      tableLabel="Failures"
      tableClassName="min-w-[44rem]"
      columns={[
        { key: "id", label: "Failure" },
        { key: "status", label: "Status" },
        { key: "workflow", label: "Workflow", className: "hidden md:table-cell" },
        { key: "instance", label: "Instance", className: "hidden xl:table-cell" },
        { key: "created", label: "Created", className: "hidden xl:table-cell" },
      ]}
      rows={rows}
      emptyText="No failures recorded yet."
    />
  );
}
