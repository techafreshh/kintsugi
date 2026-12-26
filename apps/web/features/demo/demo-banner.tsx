import type React from "react";
import Banner1 from "@/components/techa/blocks/banner/Banner1";

/**
 * Unconditional `Demo data` banner (issue #109, Techa blocks `Banner1`).
 * Rendered outside every data-state branch so the static `/demo` export always
 * carries the banner copy and visitors see the read-only context immediately.
 */
export function DemoBanner(): React.ReactElement {
  return (
    <Banner1
      title="Demo data"
      description="This public preview shows a seeded demo workspace with sample failures, diagnoses, patches, and replay reports. Everything here is read-only."
    />
  );
}
