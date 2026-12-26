import type React from "react";
import FileManager2 from "@/components/techa/app-ui/file-manager/FileManager2";
import type { FailureDetailArtifact } from "./types";

/** Stored artifact references with tenant-scoped authenticated stream links (Teacha `FileManager2`). */
export function ArtifactsCard({
  artifacts,
}: {
  artifacts: readonly FailureDetailArtifact[];
}): React.ReactElement {
  return (
    <FileManager2
      artifacts={artifacts.map((artifact) => ({
        id: artifact.id,
        label: artifact.label,
        href: artifact.href,
      }))}
    />
  );
}
