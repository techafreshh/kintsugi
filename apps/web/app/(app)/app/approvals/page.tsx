import type React from "react";
import { ApprovalsPage } from "@/features/approvals";

/** Route `/app/approvals`: thin composition of the approvals queue feature. */
export default function Page(): React.ReactElement {
  return <ApprovalsPage />;
}
