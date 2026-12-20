import type React from "react";
import { AuditPage } from "@/features/audit";

/** Route `/app/audit`: thin composition of the audit log feature. */
export default function Page(): React.ReactElement {
  return <AuditPage />;
}
