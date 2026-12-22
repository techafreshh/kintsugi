import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/**
 * Unconditional `Demo data` banner (issue #109). Rendered outside every
 * data-state branch so the static `/demo` export always carries the banner
 * copy and visitors see the read-only context immediately.
 */
export function DemoBanner(): React.ReactElement {
  return (
    <Alert variant="info" className="min-w-0">
      <AlertTitle>Demo data</AlertTitle>
      <AlertDescription>
        <p className="text-pretty">
          This public preview shows a seeded demo workspace with sample
          failures, diagnoses, patches, and replay reports. Everything here is
          read-only.
        </p>
      </AlertDescription>
    </Alert>
  );
}
