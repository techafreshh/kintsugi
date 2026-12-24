import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { formatTimestamp } from "@/features/failures/format";
import {
  patchStatusBadgeVariant,
  patchStatusLabel,
} from "@/features/failures/patch-status";
import { SectionEmptyState } from "./detail-states";
import {
  riskBadgeVariant,
  riskLabel,
} from "./format";
import { PatchDiffBody } from "./patch-diff";
import { PatchValidationResult } from "./patch-validation";
import type { FailureDetailPatch } from "./types";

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
                      variant={patchStatusBadgeVariant(patch.status)}
                      size="sm"
                      className="font-mono"
                    >
                      {patchStatusLabel(patch.status)}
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
                    <PatchDiffBody diff={patch.diff} ops={patch.ops} />
                  </div>
                  <PatchValidationResult validation={patch.validation} />
                </TabsPanel>
              );
            })}
          </Tabs>
        )}
      </CardPanel>
    </Card>
  );
}
