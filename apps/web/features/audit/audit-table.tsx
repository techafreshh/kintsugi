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
import { emptyValue, formatTimestamp } from "@/features/failures/format";
import type { AuditEventItem } from "./types";

function hashTitle(value: string | null): string {
  return emptyValue(value);
}

function HashCell({ event }: { event: AuditEventItem }): React.ReactElement {
  const before = emptyValue(event.beforeHash);
  const after = emptyValue(event.afterHash);
  return (
    <div className="flex min-w-0 flex-col gap-0.5 font-mono text-xs leading-4">
      <span
        className="block max-w-[14rem] truncate text-foreground"
        title={hashTitle(event.hash)}
      >
        <span className="text-muted-foreground">hash </span>
        {emptyValue(event.hash)}
      </span>
      <span
        className="block max-w-[14rem] truncate text-muted-foreground"
        title={hashTitle(event.prevHash)}
      >
        <span>prev </span>
        {emptyValue(event.prevHash)}
      </span>
      <span
        className="block max-w-[14rem] truncate text-muted-foreground"
        title={`${before} → ${after}`}
      >
        <span>state </span>
        {before} → {after}
      </span>
    </div>
  );
}

/**
 * Audit events table. The coss Table wrapper owns horizontal scrolling so the
 * wide hash columns never overflow the page on narrow viewports.
 */
export function AuditTable({
  events,
  countLabel,
}: {
  events: readonly AuditEventItem[];
  countLabel: string;
}): React.ReactElement {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Audit events
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {countLabel}
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Newest first. Every recorded decision keeps its actor, action, target,
          timestamp, and hash-chain fields.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        <Table aria-label="Audit events" className="min-w-[44rem]">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Action</TableHead>
              <TableHead scope="col">Target</TableHead>
              <TableHead scope="col">Actor</TableHead>
              <TableHead scope="col">Timestamp</TableHead>
              <TableHead scope="col">Hashes</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {events.map((event) => (
              <TableRow key={event.id}>
                <TableCell>
                  <span className="font-mono text-xs text-foreground">
                    {event.action}
                  </span>
                </TableCell>
                <TableCell>
                  <span
                    className="block max-w-[12rem] truncate font-mono text-xs text-muted-foreground"
                    title={emptyValue(event.target)}
                  >
                    {emptyValue(event.target)}
                  </span>
                </TableCell>
                <TableCell>
                  <span
                    className="block max-w-[10rem] truncate text-xs text-muted-foreground"
                    title={emptyValue(event.actor)}
                  >
                    {emptyValue(event.actor)}
                  </span>
                </TableCell>
                <TableCell>
                  <time
                    dateTime={event.createdAt ?? undefined}
                    className="font-mono text-xs tabular-nums text-muted-foreground"
                  >
                    {formatTimestamp(event.createdAt)}
                  </time>
                </TableCell>
                <TableCell>
                  <HashCell event={event} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardPanel>
    </Card>
  );
}
