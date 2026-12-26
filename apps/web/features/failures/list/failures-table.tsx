"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type React from "react";
import {
  Badge,
  DataTable,
  Panel,
  badgeVariant,
} from "@/components/techa/reui/kit";
import {
  emptyValue,
  formatTimestamp,
  instanceDisplayLabel,
} from "../format";
import { failureDetailPath } from "./paths";
import { failureStatusBadgeVariant, failureStatusLabel } from "./status";
import type { FailureListItem } from "./types";

/**
 * Failure queue table adapted from ReUI `DataGridFiltering1`. Rows navigate
 * to their failure detail; the wrapper owns horizontal scrolling on mobile.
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
          className="block max-w-[8.5rem] truncate font-mono text-xs underline-offset-4 outline-none transition-colors hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 sm:max-w-[16rem]"
        >
          {failure.id}
        </Link>,
        <div key="status" className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Badge
            variant={badgeVariant(failureStatusBadgeVariant(failure.status))}
          >
            {failureStatusLabel(failure.status)}
          </Badge>
          {failure.priorFailureId !== null &&
          failure.priorFailureId !== undefined ? (
            <Badge variant="secondary">Recurrence</Badge>
          ) : null}
          {failure.rollbackProposed === true ? (
            <Badge variant="warning-light">Rollback proposed</Badge>
          ) : null}
        </div>,
        <span
          key="workflow"
          className="text-muted-foreground block max-w-[10rem] truncate font-mono text-xs"
          title={emptyValue(failure.workflowId)}
        >
          {emptyValue(failure.workflowId)}
        </span>,
        <span
          key="instance"
          className="text-muted-foreground block max-w-[10rem] truncate text-xs"
          title={failure.instanceId ?? undefined}
        >
          {instanceDisplayLabel(failure.instanceLabel, failure.instanceId)}
        </span>,
        <time
          key="created"
          dateTime={failure.createdAt ?? undefined}
          className="text-muted-foreground font-mono text-xs tabular-nums"
        >
          {formatTimestamp(failure.createdAt)}
        </time>,
      ],
    };
  });

  return (
    <Panel
      title="Failure queue"
      description="Select a row to open its failure detail."
      badge={
        <Badge variant="outline" className="font-mono">
          {countLabel}
        </Badge>
      }
      contentClassName="min-w-0"
    >
      <DataTable
        label="Failures"
        minWidthClassName="min-w-[44rem]"
        columns={[
          { key: "id", label: "Failure" },
          { key: "status", label: "Status" },
          {
            key: "workflow",
            label: "Workflow",
            className: "hidden md:table-cell",
          },
          {
            key: "instance",
            label: "Instance",
            className: "hidden xl:table-cell",
          },
          {
            key: "created",
            label: "Created",
            className: "hidden xl:table-cell",
          },
        ]}
        rows={rows}
      />
    </Panel>
  );
}
