import type React from "react";
import { SectionPlaceholder } from "@/features/shell/section-placeholder";

export default function Page(): React.ReactElement {
  return (
    <SectionPlaceholder
      title="Instances"
      description="Connected n8n instances reporting failures to Kintsugi."
      emptyCopy="Connected instances will be listed here with their health and last-sync status."
    />
  );
}
