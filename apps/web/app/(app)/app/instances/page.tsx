import type React from "react";
import { InstancesPage } from "@/features/instances";

/** Route `/app/instances`: thin composition of the instances feature. */
export default function Page(): React.ReactElement {
  return <InstancesPage />;
}
