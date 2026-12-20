import type React from "react";
import { AuditPage } from "@/features/audit";

/** Route `/audit`: thin composition of the same audit screen as `/app/audit`. */
export default function Page(): React.ReactElement {
  return <AuditPage />;
}
