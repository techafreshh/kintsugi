import type React from "react";
import { SectionPlaceholder } from "@/features/shell/section-placeholder";

export default function Page(): React.ReactElement {
  return (
    <SectionPlaceholder
      title="Reports"
      description="Periodic summaries of repair health and verification outcomes."
      emptyCopy="Generated reports will appear here once failures have been processed."
    />
  );
}
