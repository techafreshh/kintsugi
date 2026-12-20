import type React from "react";
import { FailuresListPage } from "@/features/failures/list";

/** Route `/app/failures`: issue-named alias composing the failures list screen. */
export default function Page(): React.ReactElement {
  return <FailuresListPage />;
}
