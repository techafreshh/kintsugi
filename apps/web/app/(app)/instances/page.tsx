import type React from "react";
import { InstancesPage } from "@/features/instances";

/** Route `/instances` (DESIGN primary nav): thin composition of the feature. */
export default function Page(): React.ReactElement {
  return <InstancesPage />;
}
