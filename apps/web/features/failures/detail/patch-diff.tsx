import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatJsonValue,
  formatPatchOpDetail,
  formatPatchOpTarget,
} from "./format";
import type {
  FailureDetailDiff,
  FailureDetailPatchOp,
} from "./types";

function DiffTable({
  diff,
}: {
  diff: FailureDetailDiff;
}): React.ReactElement {
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border">
      <Table aria-label="Patch diff">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Node</TableHead>
            <TableHead scope="col">Path</TableHead>
            <TableHead scope="col">Before</TableHead>
            <TableHead scope="col">After</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {diff.changed.map((entry, index) => (
            <TableRow key={`${entry.node ?? "workflow"}-${entry.path}-${index}`}>
              <TableCell className="whitespace-normal break-words align-top font-mono text-xs">
                {entry.node ?? "workflow"}
              </TableCell>
              <TableCell className="whitespace-normal break-all align-top font-mono text-xs text-muted-foreground">
                {entry.path}
              </TableCell>
              <TableCell className="whitespace-normal align-top">
                <code className="block max-w-96 whitespace-pre-wrap break-all font-mono text-xs text-destructive-foreground">
                  {formatJsonValue(entry.before)}
                </code>
              </TableCell>
              <TableCell className="whitespace-normal align-top">
                <code className="block max-w-96 whitespace-pre-wrap break-all font-mono text-xs text-success-foreground">
                  {formatJsonValue(entry.after)}
                </code>
              </TableCell>
            </TableRow>
          ))}
          {diff.added.map((name, index) => (
            <TableRow key={`added-${name}-${index}`}>
              <TableCell className="whitespace-normal break-words align-top font-mono text-xs">
                {name}
              </TableCell>
              <TableCell className="whitespace-normal align-top font-mono text-xs text-muted-foreground">
                —
              </TableCell>
              <TableCell className="whitespace-normal align-top font-mono text-xs text-muted-foreground">
                —
              </TableCell>
              <TableCell className="whitespace-normal align-top">
                <Badge variant="success" size="sm">
                  Added
                </Badge>
              </TableCell>
            </TableRow>
          ))}
          {diff.removed.map((name, index) => (
            <TableRow key={`removed-${name}-${index}`}>
              <TableCell className="whitespace-normal break-words align-top font-mono text-xs">
                {name}
              </TableCell>
              <TableCell className="whitespace-normal align-top font-mono text-xs text-muted-foreground">
                —
              </TableCell>
              <TableCell className="whitespace-normal align-top">
                <Badge variant="error" size="sm">
                  Removed
                </Badge>
              </TableCell>
              <TableCell className="whitespace-normal align-top font-mono text-xs text-muted-foreground">
                —
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function OpsTable({
  ops,
}: {
  ops: readonly FailureDetailPatchOp[];
}): React.ReactElement {
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border">
      <Table aria-label="Patch operations">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Operation</TableHead>
            <TableHead scope="col">Target</TableHead>
            <TableHead scope="col">Details</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {ops.map((op, index) => (
            <TableRow key={`${op.op}-${index}`}>
              <TableCell className="whitespace-normal break-words align-top font-mono text-xs">
                {op.op}
              </TableCell>
              <TableCell className="whitespace-normal break-all align-top font-mono text-xs">
                {formatPatchOpTarget(op)}
              </TableCell>
              <TableCell className="whitespace-normal break-all align-top font-mono text-xs text-muted-foreground">
                {formatPatchOpDetail(op)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Shared side-by-side diff body with allowlisted ops fallback. */
export function PatchDiffBody({
  diff,
  ops,
}: {
  diff: FailureDetailDiff;
  ops: readonly FailureDetailPatchOp[];
}): React.ReactElement {
  const diffCount =
    diff.changed.length + diff.added.length + diff.removed.length;
  if (diffCount > 0) return <DiffTable diff={diff} />;
  if (ops.length > 0) return <OpsTable ops={ops} />;
  return (
    <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-3 text-pretty text-xs text-muted-foreground">
      No diff or operations were recorded for this patch.
    </p>
  );
}
