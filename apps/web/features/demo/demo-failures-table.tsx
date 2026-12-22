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
import {
  failureStatusBadgeVariant,
  failureStatusLabel,
} from "@/features/failures/list/status";
import { cn } from "@/lib/utils";
import type { DemoFailureListItem } from "./types.js";

function failureButtonLabel(failure: DemoFailureListItem): string {
  return failure.errorMessage ?? failure.workflowId ?? failure.id;
}

/**
 * Responsive demo failure list: rows are real buttons that select the inline
 * preview; secondary columns hide on narrow screens and the coss Table wrapper
 * owns any horizontal scrolling.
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
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Demo failures
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {failures.length} {failures.length === 1 ? "failure" : "failures"}
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Select a failure to preview its timeline, diagnosis, patch, and
          replay report.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        <Table aria-label="Demo failures">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Failure</TableHead>
              <TableHead scope="col">Status</TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                Workflow
              </TableHead>
              <TableHead scope="col" className="hidden lg:table-cell">
                Created
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {failures.map((failure) => {
              const selected = failure.id === selectedId;
              return (
                <TableRow
                  key={failure.id}
                  data-state={selected ? "selected" : undefined}
                >
                  <TableCell className="whitespace-normal align-top">
                    <button
                      type="button"
                      onClick={() => onSelect(failure.id)}
                      aria-pressed={selected}
                      aria-controls="demo-detail-preview"
                      className={cn(
                        "flex w-full min-w-0 max-w-full flex-col gap-1 rounded-md border px-3 py-2 text-left outline-none transition-colors motion-safe:duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card",
                        selected
                          ? "border-primary/60 bg-accent/50"
                          : "border-border bg-transparent hover:bg-accent/30",
                      )}
                    >
                      <span className="break-words text-sm font-medium text-foreground">
                        {failureButtonLabel(failure)}
                      </span>
                      <span className="break-all font-mono text-xs text-muted-foreground">
                        {failure.id}
                      </span>
                    </button>
                  </TableCell>
                  <TableCell className="align-top">
                    <Badge
                      variant={failureStatusBadgeVariant(failure.status)}
                      size="sm"
                      className="font-mono"
                    >
                      {failureStatusLabel(failure.status)}
                    </Badge>
                  </TableCell>
                  <TableCell className="hidden whitespace-normal align-top md:table-cell">
                    <span
                      className="block max-w-[12rem] break-all font-mono text-xs text-muted-foreground"
                      title={emptyValue(failure.workflowId)}
                    >
                      {emptyValue(failure.workflowId)}
                    </span>
                  </TableCell>
                  <TableCell className="hidden align-top lg:table-cell">
                    <time
                      dateTime={failure.createdAt ?? undefined}
                      className="block max-w-[12rem] whitespace-normal font-mono text-xs tabular-nums text-muted-foreground"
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
