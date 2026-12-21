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
import { formatCount } from "./format";
import type { BenchCase } from "./types";

/**
 * Supporting golden-set case results table. Secondary columns hide below md
 * so the case id and pass/fail outcome stay readable on mobile.
 */
export function BenchCasesTable({
  cases,
}: {
  cases: readonly BenchCase[];
}): React.ReactElement {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Golden set cases
          </CardTitle>
          <Badge
            variant="outline"
            size="sm"
            className="font-mono tabular-nums"
          >
            {formatCount(cases.length)} cases
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Per-case results from the deterministic golden eval: failure class,
          replay outcome, and cassette violations.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        {cases.length === 0 ? (
          <p className="px-4 py-5 text-xs text-pretty text-muted-foreground">
            No case results in this snapshot yet. Run npm run bench to evaluate
            the golden dataset.
          </p>
        ) : (
          <Table aria-label="Golden set case results">
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="px-1.5 sm:px-2.5">
                  Case
                </TableHead>
                <TableHead scope="col" className="px-1.5 sm:px-2.5">
                  Outcome
                </TableHead>
                <TableHead
                  scope="col"
                  className="hidden px-1.5 md:table-cell md:px-2.5"
                >
                  Failure class
                </TableHead>
                <TableHead
                  scope="col"
                  className="hidden px-1.5 md:table-cell md:px-2.5"
                >
                  Replay
                </TableHead>
                <TableHead
                  scope="col"
                  className="hidden px-1.5 text-right md:table-cell md:px-2.5"
                >
                  Violations
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cases.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="max-w-0 whitespace-normal px-1.5 py-2.5 align-top sm:px-2.5">
                    <span
                      translate="no"
                      className="break-all font-mono text-xs text-foreground"
                    >
                      {entry.id}
                    </span>
                    {entry.reasons.length > 0 ? (
                      <span className="mt-1 block break-words text-[11px] text-destructive-foreground">
                        {entry.reasons[0]}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="px-1.5 py-2.5 align-top sm:px-2.5">
                    <Badge
                      variant={entry.passed ? "success" : "error"}
                      size="sm"
                    >
                      {entry.passed ? "Passed" : "Failed"}
                    </Badge>
                  </TableCell>
                  <TableCell className="hidden whitespace-normal break-words px-1.5 py-2.5 align-top font-mono text-xs text-foreground md:table-cell md:px-2.5">
                    {entry.failureClass ?? "—"}
                  </TableCell>
                  <TableCell className="hidden px-1.5 py-2.5 align-top md:table-cell md:px-2.5">
                    <Badge
                      variant={
                        entry.replayOutcome === "passed"
                          ? "success"
                          : entry.replayOutcome === "failed"
                            ? "warning"
                            : "error"
                      }
                      size="sm"
                      className="font-mono"
                    >
                      {entry.replayOutcome}
                    </Badge>
                  </TableCell>
                  <TableCell className="hidden px-1.5 py-2.5 text-right align-top font-mono text-xs tabular-nums text-foreground md:table-cell md:px-2.5">
                    {formatCount(entry.violations)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardPanel>
    </Card>
  );
}
