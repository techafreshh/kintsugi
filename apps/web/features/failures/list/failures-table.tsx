"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  emptyValue,
  formatTimestamp,
  instanceDisplayLabel,
} from "../format";
import { failureDetailPath } from "./paths";
import { failureStatusBadgeVariant, failureStatusLabel } from "./status";
import type { FailureListItem } from "./types";

/**
 * Failure queue table. The coss Table wrapper owns horizontal scrolling so
 * wide rows never overflow the page; secondary columns hide on narrow screens.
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

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Failure queue
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {countLabel}
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Select a row to open its failure detail.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        <Table aria-label="Failures">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Failure</TableHead>
              <TableHead scope="col">Status</TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                Workflow
              </TableHead>
              <TableHead scope="col" className="hidden xl:table-cell">
                Instance
              </TableHead>
              <TableHead scope="col" className="hidden xl:table-cell">
                Created
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {failures.map((failure) => {
              const href = failureDetailPath(failure.id);
              return (
                <TableRow
                  key={failure.id}
                  className="cursor-pointer"
                  onClick={(event) => handleRowClick(event, href)}
                >
                  <TableCell>
                    <Link
                      href={href}
                      title={failure.id}
                      className="block max-w-[8.5rem] truncate rounded-sm font-mono text-xs text-foreground outline-none underline-offset-4 transition-colors motion-safe:duration-150 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card sm:max-w-[16rem]"
                    >
                      {failure.id}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <Badge
                        variant={failureStatusBadgeVariant(failure.status)}
                        size="sm"
                      >
                        {failureStatusLabel(failure.status)}
                      </Badge>
                      {failure.priorFailureId !== null &&
                      failure.priorFailureId !== undefined ? (
                        <Badge variant="secondary" size="sm">
                          Recurrence
                        </Badge>
                      ) : null}
                      {failure.rollbackProposed === true ? (
                        <Badge variant="warning" size="sm">
                          Rollback proposed
                        </Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <span
                      className="block max-w-[10rem] truncate font-mono text-xs text-muted-foreground"
                      title={emptyValue(failure.workflowId)}
                    >
                      {emptyValue(failure.workflowId)}
                    </span>
                  </TableCell>
                  <TableCell className="hidden xl:table-cell">
                    <span
                      className="block max-w-[10rem] truncate text-xs text-muted-foreground"
                      title={failure.instanceId ?? undefined}
                    >
                      {instanceDisplayLabel(
                        failure.instanceLabel,
                        failure.instanceId,
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="hidden xl:table-cell">
                    <time
                      dateTime={failure.createdAt ?? undefined}
                      className="font-mono text-xs tabular-nums text-muted-foreground"
                    >
                      {formatTimestamp(failure.createdAt)}
                    </time>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardPanel>
    </Card>
  );
}
