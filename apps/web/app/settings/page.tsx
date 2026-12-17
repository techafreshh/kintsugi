import type React from "react";
import { SectionPlaceholder } from "@/features/shell/section-placeholder";

export default function Page(): React.ReactElement {
  return (
    <SectionPlaceholder
      title="Settings"
      description="Workspace configuration for instances, tokens, and notifications."
      emptyCopy="Configuration options will be available here, including instance tokens and notification channels."
    />
  );
}
