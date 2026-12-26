import type React from "react";
import {
  Badge,
  DataTable,
  Panel,
} from "@/components/techa/reui/kit";
import { emptyValue, formatTimestamp } from "@/features/failures/format";
import type { AuditEventItem } from "./types";

function hashTitle(value: string | null): string {
  return emptyValue(value);
}

/**
 * Audit events table adapted from ReUI `DataGridFiltering1`. The shared
 * scroll wrapper keeps wide hash columns from overflowing on mobile.
 */
export function AuditTable({
  events,
  countLabel,
}: {
  events: readonly AuditEventItem[];
  countLabel: string;
}): React.ReactElement {
  const rows = events.map((event) => {
    const before = emptyValue(event.beforeHash);
    const after = emptyValue(event.afterHash);
    const hash = emptyValue(event.hash);
    const prevHash = emptyValue(event.prevHash);
    return {
      key: event.id,
      cells: [
        <span key="action" className="font-mono text-xs">
          {event.action}
        </span>,
        <span
          key="target"
          className="text-muted-foreground block max-w-[12rem] truncate font-mono text-xs"
          title={emptyValue(event.target)}
        >
          {emptyValue(event.target)}
        </span>,
        <span
          key="actor"
          className="text-muted-foreground block max-w-[10rem] truncate text-xs"
          title={emptyValue(event.actor)}
        >
          {emptyValue(event.actor)}
        </span>,
        <time
          key="created"
          dateTime={event.createdAt ?? undefined}
          className="text-muted-foreground font-mono text-xs tabular-nums"
        >
          {formatTimestamp(event.createdAt)}
        </time>,
        <div
          key="hashes"
          className="flex min-w-0 flex-col gap-0.5 font-mono text-xs leading-4"
        >
          <span
            className="block max-w-[14rem] truncate"
            title={hashTitle(event.hash)}
          >
            <span className="text-muted-foreground">hash </span>
            {hash}
          </span>
          <span
            className="text-muted-foreground block max-w-[14rem] truncate"
            title={hashTitle(event.prevHash)}
          >
            <span>prev </span>
            {prevHash}
          </span>
          <span
            className="text-muted-foreground block max-w-[14rem] truncate"
            title={`${before} → ${after}`}
          >
            <span>state </span>
            {before} → {after}
          </span>
        </div>,
      ],
    };
  });

  return (
    <Panel
      title="Audit events"
      description="Newest first. Every recorded decision keeps its actor, action, target, timestamp, and hash-chain fields."
      badge={
        <Badge variant="outline" className="font-mono">
          {countLabel}
        </Badge>
      }
    >
      <DataTable
        label="Audit events"
        columns={[
          { key: "action", label: "Action" },
          { key: "target", label: "Target" },
          { key: "actor", label: "Actor" },
          { key: "created", label: "Timestamp" },
          { key: "hashes", label: "Hashes" },
        ]}
        rows={rows}
        minWidthClassName="min-w-[44rem]"
      />
    </Panel>
  );
}
