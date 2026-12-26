"use client";

import type React from "react";
import { useState } from "react";
import {
  Badge,
  Panel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  badgeVariant,
} from "@/components/techa/reui/kit";
import { formatTimestamp } from "@/features/failures/format";
import {
  patchStatusBadgeVariant,
  patchStatusLabel,
} from "@/features/failures/patch-status";
import { riskBadgeVariant, riskLabel } from "./format";
import { PatchDiffBody } from "./patch-diff";
import { PatchValidationResult } from "./patch-validation";
import type { FailureDetailPatch } from "./types";

/** Patch card: one ReUI tab per patch, risk/status badges, and the diff table. */
export function PatchCard({
  patches,
}: {
  patches: readonly FailureDetailPatch[];
}): React.ReactElement {
  const defaultPatch =
    patches.length > 0 ? patches[patches.length - 1] : null;
  const [activeId, setActiveId] = useState<string | null>(
    defaultPatch?.id ?? null,
  );
  const activePatch =
    patches.find((patch) => patch.id === activeId) ?? defaultPatch;

  return (
    <Panel
      title="Patch"
      description="Minimal allowlisted change with its risk label and exact before/after diff."
      badge={
        <Badge variant="outline" className="font-mono">
          {patches.length} patches
        </Badge>
      }
      contentClassName="flex min-w-0 flex-col gap-4"
    >
      {patches.length === 0 || activePatch === null ? (
        <div className="flex flex-col items-start gap-1.5">
          <Badge variant="secondary">Empty</Badge>
          <p className="text-muted-foreground text-pretty text-sm">
            No patch has been planned yet. A patch appears once diagnosis and
            planning produce an allowlisted fix.
          </p>
        </div>
      ) : (
        <Tabs
          value={activePatch.id}
          onValueChange={(next: unknown) => {
            if (typeof next === "string") setActiveId(next);
          }}
          className="min-w-0 gap-4"
        >
          <TabsList
            aria-label="Patches"
            variant="line"
            className="max-w-full overflow-x-auto"
          >
            {patches.map((patch, index) => (
              <TabsTrigger key={patch.id} value={patch.id} className="shrink-0">
                Patch {index + 1}
              </TabsTrigger>
            ))}
          </TabsList>
          {patches.map((patch) => (
            <TabsContent key={patch.id} value={patch.id} className="min-w-0">
              <div className="flex min-w-0 flex-col gap-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge
                    variant="outline"
                    className="max-w-full font-mono break-all whitespace-normal"
                  >
                    {patch.id}
                  </Badge>
                  <Badge
                    variant={badgeVariant(patchStatusBadgeVariant(patch.status))}
                    className="font-mono"
                  >
                    {patchStatusLabel(patch.status)}
                  </Badge>
                  <span className="text-muted-foreground text-xs">Risk</span>
                  <Badge
                    variant={badgeVariant(riskBadgeVariant(patch.riskLevel))}
                    className="font-mono"
                  >
                    {riskLabel(patch.riskLevel)}
                  </Badge>
                </div>
                <p className="text-muted-foreground font-mono text-xs tabular-nums">
                  Created{" "}
                  <time dateTime={patch.createdAt ?? undefined}>
                    {formatTimestamp(patch.createdAt)}
                  </time>
                </p>
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="text-sm font-medium">Side-by-side diff</h3>
                    <Badge variant="outline" className="font-mono">
                      {patch.diff.changed.length +
                        patch.diff.added.length +
                        patch.diff.removed.length}{" "}
                      changes
                    </Badge>
                  </div>
                  <PatchDiffBody diff={patch.diff} ops={patch.ops} />
                </div>
                <PatchValidationResult validation={patch.validation} />
              </div>
            </TabsContent>
          ))}
        </Tabs>
      )}
    </Panel>
  );
}
