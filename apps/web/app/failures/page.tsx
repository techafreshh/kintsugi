import type React from "react";
import { SectionPlaceholder } from "@/features/shell/section-placeholder";

export default function Page(): React.ReactElement {
  return (
    <SectionPlaceholder
      title="Failures"
      description="Open failure queue across connected n8n instances."
      emptyCopy="Failures reported by connected instances will appear here with diagnosis and verification detail."
    />
  );
}
