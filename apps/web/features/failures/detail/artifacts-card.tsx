import type React from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { SectionEmptyState } from "./detail-states";
import type { FailureDetailArtifact } from "./types";

/** Stored artifact references with tenant-scoped authenticated stream links. */
export function ArtifactsCard({
  artifacts,
}: {
  artifacts: readonly FailureDetailArtifact[];
}): React.ReactElement {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Artifacts
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {artifacts.length} artifacts
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Stored failure, replay log, execution, workflow, and snapshot
          artifacts streamed through tenant-scoped authenticated links.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        {artifacts.length === 0 ? (
          <SectionEmptyState message="No artifacts were stored for this failure." />
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {artifacts.map((artifact) => (
              <li
                key={artifact.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-4 sm:p-6"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="break-words text-sm font-medium text-foreground">
                    {artifact.label}
                  </span>
                  <span className="break-all font-mono text-xs text-muted-foreground">
                    {artifact.id}
                  </span>
                </div>
                <a
                  href={artifact.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ variant: "outline", size: "xs" })}
                >
                  View artifact
                </a>
              </li>
            ))}
          </ul>
        )}
      </CardPanel>
    </Card>
  );
}
