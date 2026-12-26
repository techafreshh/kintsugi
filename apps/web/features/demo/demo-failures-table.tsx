import type React from "react";
import DataTable6 from "@/components/techa/app-ui/data-table/DataTable6";
import { toTBadgeVariant } from "@/components/techa/kit";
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
 * Responsive demo failure list (Teacha `DataTable6`): rows are real buttons
 * that select the inline preview.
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
  return (
    <DataTable6
      detailId="demo-detail-preview"
      countLabel={`${failures.length} ${failures.length === 1 ? "failure" : "failures"}`}
      selectedId={selectedId}
      onSelect={onSelect}
      rows={failures.map((failure) => ({
        id: failure.id,
        title: failureButtonLabel(failure),
        statusLabel: failureStatusLabel(failure.status),
        statusTone: toTBadgeVariant(failureStatusBadgeVariant(failure.status)),
        workflowId: emptyValue(failure.workflowId),
        createdAt: failure.createdAt ?? undefined,
        createdText: formatTimestamp(failure.createdAt),
      }))}
    />
  );
}
