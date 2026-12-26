import type React from "react";
import DataTable4 from "@/components/techa/app-ui/data-table/DataTable4";
import { emptyValue, formatTimestamp } from "@/features/failures/format";
import type { AuditEventItem } from "./types";

function hashTitle(value: string | null): string {
  return emptyValue(value);
}

/**
 * Audit events table (Teacha `DataTable4`). The shared scroll wrapper keeps
 * the wide hash columns from overflowing the page on narrow viewports.
 */
export function AuditTable({
  events,
  countLabel,
}: {
  events: readonly AuditEventItem[];
  countLabel: string;
}): React.ReactElement {
  return (
    <DataTable4
      countLabel={countLabel}
      rows={events.map((event) => {
        const before = emptyValue(event.beforeHash);
        const after = emptyValue(event.afterHash);
        return {
          key: event.id,
          action: event.action,
          target: emptyValue(event.target),
          actor: emptyValue(event.actor),
          createdAt: event.createdAt ?? undefined,
          createdText: formatTimestamp(event.createdAt),
          hash: emptyValue(event.hash),
          prevHash: emptyValue(event.prevHash),
          beforeHash: before,
          afterHash: after,
          hashTitle: hashTitle(event.hash),
          prevTitle: hashTitle(event.prevHash),
          stateTitle: `${before} → ${after}`,
        };
      })}
    />
  );
}
