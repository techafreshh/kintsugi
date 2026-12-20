import type React from "react";
import { SectionPlaceholder } from "@/features/shell/section-placeholder";

export default function Page(): React.ReactElement {
  return (
    <SectionPlaceholder
      title="Audit"
      description="Every automated decision made by the repair pipeline."
      emptyCopy="Decision records and agent traces will be browsable here once repairs run."
    />
  );
}
