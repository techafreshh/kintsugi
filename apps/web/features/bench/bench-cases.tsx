import type React from "react";
import {
  Badge,
  DataTable,
  Panel,
} from "@/components/techa/reui/kit";
import { formatCount } from "./format";
import type { BenchCase } from "./types";

/**
 * Supporting golden-set case results table (ReUI data-grid panel). Secondary
 * columns hide below md so the case id and pass/fail outcome stay readable.
 */
export function BenchCasesTable({
  cases,
}: {
  cases: readonly BenchCase[];
}): React.ReactElement {
  return (
    <Panel
      title="Golden set cases"
      description="Per-case results from the deterministic golden eval: failure class, replay outcome, and cassette violations."
      badge={
        <Badge variant="outline" className="font-mono">
          {formatCount(cases.length)} cases
        </Badge>
      }
      contentClassName="min-w-0"
    >
      {cases.length === 0 ? (
        <p className="text-muted-foreground text-pretty text-sm">
          No case results in this snapshot yet. Run npm run bench to evaluate
          the golden dataset.
        </p>
      ) : (
        <DataTable
          label="Golden set case results"
          columns={[
            { key: "case", label: "Case" },
            { key: "outcome", label: "Outcome" },
            {
              key: "failureClass",
              label: "Failure class",
              className: "hidden md:table-cell",
            },
            {
              key: "replay",
              label: "Replay",
              className: "hidden md:table-cell",
            },
            {
              key: "violations",
              label: "Violations",
              className: "hidden text-right md:table-cell",
            },
          ]}
          rows={cases.map((entry) => ({
            key: entry.id,
            cells: [
              <div key="case" className="min-w-0 max-w-[16rem]">
                <span
                  translate="no"
                  className="font-mono text-xs break-all"
                >
                  {entry.id}
                </span>
                {entry.reasons.length > 0 ? (
                  <span className="text-destructive-foreground mt-1 block text-[11px] break-words">
                    {entry.reasons[0]}
                  </span>
                ) : null}
              </div>,
              <Badge
                key="outcome"
                variant={entry.passed ? "success-light" : "destructive-light"}
              >
                {entry.passed ? "Passed" : "Failed"}
              </Badge>,
              <span key="failureClass" className="font-mono text-xs break-words">
                {entry.failureClass ?? "—"}
              </span>,
              <Badge
                key="replay"
                variant={
                  entry.replayOutcome === "passed"
                    ? "success-light"
                    : entry.replayOutcome === "failed"
                      ? "warning-light"
                      : "destructive-light"
                }
                className="font-mono"
              >
                {entry.replayOutcome}
              </Badge>,
              <span
                key="violations"
                className="font-mono text-xs tabular-nums"
              >
                {formatCount(entry.violations)}
              </span>,
            ],
          }))}
          minWidthClassName="min-w-[36rem]"
        />
      )}
    </Panel>
  );
}
