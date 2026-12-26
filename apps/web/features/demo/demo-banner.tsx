import type React from "react";
import { Callout } from "@/components/techa/reui/kit";

/**
 * Unconditional `Demo data` banner. Rendered outside every data-state branch
 * so the static `/demo` export always carries the banner copy.
 */
export function DemoBanner(): React.ReactElement {
  return (
    <Callout variant="info" title="Demo data">
      <p className="min-w-0 text-pretty text-sm">Public read-only sample data.</p>
    </Callout>
  );
}
