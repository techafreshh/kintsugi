import type React from "react";
import { Badge, Callout } from "@/components/techa/reui/kit";

/**
 * Unconditional `Demo data` banner. Rendered outside every data-state branch
 * so the static `/demo` export always carries the banner copy and visitors
 * see the read-only context immediately.
 */
export function DemoBanner(): React.ReactElement {
  return (
    <Callout variant="info" title="Demo data">
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <p className="min-w-0 text-pretty text-sm">
          This public preview shows a seeded demo workspace with sample
          failures, diagnoses, patches, and replay reports. Everything here is
          read-only.
        </p>
        <Badge variant="outline" className="font-mono">
          Read-only
        </Badge>
      </div>
    </Callout>
  );
}
