import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

/**
 * Unconditional `Demo data` banner and page heading (issue #109). Rendered
 * outside every data-state branch so the static `/demo` export always carries
 * the banner copy and visitors see the read-only context immediately.
 */
export function DemoBanner(): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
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
      <header className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Public demo
          </h1>
          <Badge variant="outline" size="sm" className="font-mono">
            Read-only
          </Badge>
        </div>
        <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
          Inspect sample failures from a demo n8n workspace, then select one to
          preview its execution timeline, diagnosis, patch diff, and replay
          report.
        </p>
      </header>
    </div>
  );
}
