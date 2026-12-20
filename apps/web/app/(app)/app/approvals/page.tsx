import type React from "react";
import { SectionPlaceholder } from "@/features/shell/section-placeholder";

/** Route `/app/approvals`: placeholder target for the failure detail approval link. */
export default function Page(): React.ReactElement {
  return (
    <SectionPlaceholder
      title="Approvals"
      description="Review, approve, roll back, or send back patches awaiting a human decision."
      emptyCopy="Approval requests will appear here once a verified patch is awaiting approval."
    />
  );
}
