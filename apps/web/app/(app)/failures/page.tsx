import type React from "react";
import { FailuresListPage } from "@/features/failures/list";

/** Route `/failures`: thin composition of the failures list feature screen. */
export default function Page(): React.ReactElement {
  return <FailuresListPage />;
}
