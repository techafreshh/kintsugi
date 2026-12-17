import type React from "react";
import { OverviewPage } from "@/features/overview/overview-page";

/** Route `/`: thin composition of the inbox-first Overview feature. */
export default function Page(): React.ReactElement {
  return <OverviewPage />;
}
