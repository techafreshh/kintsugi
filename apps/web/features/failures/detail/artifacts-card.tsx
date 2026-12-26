import type React from "react";
import {
  Badge,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  Panel,
  buttonClass,
} from "@/components/techa/reui/kit";
import type { FailureDetailArtifact } from "./types";

/** Stored artifact references adapted from ReUI `FileManager2` / `List5` rows. */
export function ArtifactsCard({
  artifacts,
}: {
  artifacts: readonly FailureDetailArtifact[];
}): React.ReactElement {
  return (
    <Panel
      title="Artifacts"
      description="Stored failure, replay log, execution, workflow, and snapshot artifacts streamed through tenant-scoped authenticated links."
      badge={
        <Badge variant="outline" className="font-mono">
          {artifacts.length} artifacts
        </Badge>
      }
    >
      {artifacts.length === 0 ? (
        <div className="flex flex-col items-start gap-1.5">
          <Badge variant="secondary">Empty</Badge>
          <p className="text-muted-foreground text-pretty text-sm">
            No artifacts were stored for this failure.
          </p>
        </div>
      ) : (
        <ItemGroup className="gap-2">
          {artifacts.map((artifact) => (
            <Item
              key={artifact.id}
              variant="outline"
              className="min-w-0 flex-wrap justify-between gap-3 p-3"
            >
              <ItemContent className="min-w-0">
                <ItemTitle className="text-sm font-medium break-words">
                  {artifact.label}
                </ItemTitle>
                <ItemDescription className="font-mono text-xs break-all">
                  {artifact.id}
                </ItemDescription>
              </ItemContent>
              <ItemActions className="shrink-0">
                <a
                  href={artifact.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClass("outline", "sm")}
                >
                  View artifact
                </a>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
    </Panel>
  );
}
