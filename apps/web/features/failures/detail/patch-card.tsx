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
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { formatTimestamp } from "@/features/failures/format";
import { statusBadgeVariant, statusLabel } from "@/features/failures/list/status";
import { SectionEmptyState } from "./detail-states";
import {
  formatJsonValue,
  formatPatchOpDetail,
  formatPatchOpTarget,
  riskBadgeVariant,
  riskLabel,
} from "./format";
import type {
  FailureDetailDiff,
  FailureDetailPatch,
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

/**
 * Patch card: one tab per patch, risk/status badges, and a side-by-side
 * before/after diff table (falling back to allowlisted operations).
 */
export function PatchCard({
  patches,
}: {
  patches: readonly FailureDetailPatch[];
}): React.ReactElement {
  const defaultPatch =
    patches.length > 0 ? patches[patches.length - 1] : null;
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Patch
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {patches.length} patches
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Minimal allowlisted change with its risk label and exact before/after
          diff.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        {patches.length === 0 || defaultPatch === null ? (
          <SectionEmptyState message="No patch has been planned yet. A patch appears once diagnosis and planning produce an allowlisted fix." />
        ) : (
          <Tabs defaultValue={defaultPatch.id} className="min-w-0 gap-0">
            <div className="max-w-full overflow-x-auto border-b border-border px-4 py-2 sm:px-6">
              <TabsList aria-label="Patches">
                {patches.map((patch, index) => (
                  <TabsTab key={patch.id} value={patch.id}>
                    Patch {index + 1}
                  </TabsTab>
                ))}
              </TabsList>
            </div>
            {patches.map((patch) => {
              const diffCount =
                patch.diff.changed.length +
                patch.diff.added.length +
                patch.diff.removed.length;
              const hasDiff = diffCount > 0;
              return (
                <TabsPanel
                  key={patch.id}
                  value={patch.id}
                  className="flex min-w-0 flex-col gap-4 p-4 sm:p-6"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge
                      variant="outline"
                      size="sm"
                      className="max-w-full whitespace-normal break-all font-mono"
                    >
                      {patch.id}
                    </Badge>
                    <Badge
                      variant={statusBadgeVariant(patch.status)}
                      size="sm"
                      className="font-mono"
                    >
                      {statusLabel(patch.status)}
                    </Badge>
                    <span className="text-xs text-muted-foreground">Risk</span>
                    <Badge
                      variant={riskBadgeVariant(patch.riskLevel)}
                      size="sm"
                      className="font-mono"
                    >
                      {riskLabel(patch.riskLevel)}
                    </Badge>
                  </div>
                  <p className="font-mono text-xs tabular-nums text-muted-foreground">
                    Created{" "}
                    <time dateTime={patch.createdAt ?? undefined}>
                      {formatTimestamp(patch.createdAt)}
                    </time>
                  </p>
                  <div className="flex min-w-0 flex-col gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        Side-by-side diff
                      </h3>
                      <Badge
                        variant="outline"
                        size="sm"
                        className="font-mono tabular-nums"
                      >
                        {diffCount} changes
                      </Badge>
                    </div>
                    {hasDiff ? (
                      <DiffTable diff={patch.diff} />
                    ) : patch.ops.length > 0 ? (
                      <OpsTable ops={patch.ops} />
                    ) : (
                      <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-3 text-pretty text-xs text-muted-foreground">
                        No diff or operations were recorded for this patch.
                      </p>
                    )}
                  </div>
                </TabsPanel>
              );
            })}
          </Tabs>
        )}
      </CardPanel>
    </Card>
  );
}
