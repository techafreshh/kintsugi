import type React from "react";
import { FailureDetailPage } from "@/features/failures/detail";

/** Placeholder id exported once; the client screen derives the real id from the pathname. */
export function generateStaticParams(): Array<{ id: string }> {
  return [{ id: "unknown" }];
}

/** Route `/app/failures/[id]`: thin composition of the failure detail feature. */
export default function Page(): React.ReactElement {
  return <FailureDetailPage />;
}
