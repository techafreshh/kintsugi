import type React from "react";
import DataTable1 from "@/components/techa/app-ui/data-table/DataTable1";
import { TBadge } from "@/components/techa/kit";
import { formatCount } from "./format";
import type { BenchCase } from "./types";

/**
 * Supporting golden-set case results table (Teacha `DataTable1`). Secondary
 * columns hide below md so the case id and pass/fail outcome stay readable.
 */
export function BenchCasesTable({
  cases,
}: {
  cases: readonly BenchCase[];
}): React.ReactElement {
  return (
    <DataTable1
      title="Golden set cases"
      description="Per-case results from the deterministic golden eval: failure class, replay outcome, and cassette violations."
      badge={`${formatCount(cases.length)} cases`}
      tableLabel="Golden set case results"
      columns={[
        { key: "case", label: "Case" },
        { key: "outcome", label: "Outcome" },
        { key: "failureClass", label: "Failure class", className: "hidden md:table-cell" },
        { key: "replay", label: "Replay", className: "hidden md:table-cell" },
        { key: "violations", label: "Violations", className: "hidden text-right md:table-cell" },
      ]}
      rows={cases.map((entry) => ({
        key: entry.id,
        cells: [
          <div key="case" className="min-w-0 max-w-[16rem]">
            <span
              translate="no"
              className="font-mono text-[12px]/[16px] break-all text-neutral-900 dark:text-neutral-100"
            >
              {entry.id}
            </span>
            {entry.reasons.length > 0 ? (
              <span className="mt-1 block text-[11px]/[16px] break-words text-destructive-foreground">
                {entry.reasons[0]}
              </span>
            ) : null}
          </div>,
          <TBadge key="outcome" variant={entry.passed ? "success" : "error"}>
            {entry.passed ? "Passed" : "Failed"}
          </TBadge>,
          <span
            key="failureClass"
            className="font-mono text-[12px]/[16px] break-words text-neutral-900 dark:text-neutral-100"
          >
            {entry.failureClass ?? "—"}
          </span>,
          <TBadge
            key="replay"
            variant={
              entry.replayOutcome === "passed"
                ? "success"
                : entry.replayOutcome === "failed"
                  ? "warning"
                  : "error"
            }
            className="font-mono"
          >
            {entry.replayOutcome}
          </TBadge>,
          <span
            key="violations"
            className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100"
          >
            {formatCount(entry.violations)}
          </span>,
        ],
      }))}
      emptyText="No case results in this snapshot yet. Run npm run bench to evaluate the golden dataset."
    />
  );
}
