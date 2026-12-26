import type React from "react";
import {
  Badge,
  DataTable,
  Panel,
  badgeVariant,
} from "@/components/techa/reui/kit";
import { emptyValue, formatTimestamp } from "@/features/failures/format";
import {
  failureStatusBadgeVariant,
  failureStatusLabel,
} from "@/features/failures/list/status";
import type { DemoFailureListItem } from "./types";

function failureButtonLabel(failure: DemoFailureListItem): string {
  return failure.errorMessage ?? failure.workflowId ?? failure.id;
}

/**
 * Responsive demo failure list adapted from ReUI `DataTable6`: rows are real
 * buttons that select the inline preview.
 */
export function DemoFailuresTable({
  failures,
  selectedId,
  onSelect,
}: {
  failures: readonly DemoFailureListItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}): React.ReactElement {
  const countLabel = `${failures.length} ${failures.length === 1 ? "failure" : "failures"}`;
  const rows = failures.map((failure) => {
    const selected = failure.id === selectedId;
    return {
      key: failure.id,
      dataState: selected ? "selected" : undefined,
      cells: [
        <button
          key="failure"
          type="button"
          onClick={() => onSelect(failure.id)}
          aria-pressed={selected}
          aria-controls="demo-detail-preview"
          className={`flex w-full max-w-full min-w-0 cursor-pointer flex-col gap-1 rounded-lg border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 ${
            selected
              ? "border-primary/60 bg-muted/60"
              : "border-border bg-transparent hover:bg-muted/40"
          }`}
        >
          <span className="text-sm font-medium break-words">
            {failureButtonLabel(failure)}
          </span>
          <span className="text-muted-foreground font-mono text-xs break-all">
            {failure.id}
          </span>
        </button>,
        <Badge
          key="status"
          variant={badgeVariant(failureStatusBadgeVariant(failure.status))}
          className="font-mono"
        >
          {failureStatusLabel(failure.status)}
        </Badge>,
        <span
          key="workflow"
          className="text-muted-foreground block max-w-[12rem] font-mono text-xs break-all"
          title={emptyValue(failure.workflowId)}
        >
          {emptyValue(failure.workflowId)}
        </span>,
        <time
          key="created"
          dateTime={failure.createdAt ?? undefined}
          className="text-muted-foreground block max-w-[12rem] font-mono text-xs tabular-nums"
        >
          {formatTimestamp(failure.createdAt)}
        </time>,
      ],
    };
  });

  return (
    <Panel
      title="Demo failures"
      description="Select a failure to preview its timeline, diagnosis, patch, and replay report."
      badge={
        <Badge variant="outline" className="font-mono">
          {countLabel}
        </Badge>
      }
      contentClassName="min-w-0"
    >
      <DataTable
        label="Demo failures"
        columns={[
          { key: "failure", label: "Failure" },
          { key: "status", label: "Status" },
          {
            key: "workflow",
            label: "Workflow",
            className: "hidden md:table-cell",
          },
          {
            key: "created",
            label: "Created",
            className: "hidden lg:table-cell",
          },
        ]}
        rows={rows}
        minWidthClassName="min-w-[36rem]"
      />
    </Panel>
  );
}
