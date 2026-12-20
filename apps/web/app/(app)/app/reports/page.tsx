import type React from "react";
import { ReportsPage } from "@/features/reports";

/** Route `/app/reports`: thin composition of the same reports screen. */
export default function Page(): React.ReactElement {
  return <ReportsPage />;
}
