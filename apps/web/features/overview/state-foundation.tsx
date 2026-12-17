import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardPanel, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Visible reference for the four required interface states on the Overview
 * surface: loading (Skeleton), empty (Badge + copy), error (Alert), disabled
 * (Button disabled with reason). Later feature screens reuse these shapes.
 */
export function StateFoundation(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Interface states
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono">
            foundation
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Each data surface ships these four states. This panel is the visual
          contract for later screens.
        </p>
      </CardHeader>
      <CardPanel className="grid min-w-0 gap-4 pt-0 sm:grid-cols-2">
        <section aria-label="Loading state" className="min-w-0 rounded-lg border border-border p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Loading
            </h3>
            <span className="font-mono text-xs text-muted-foreground">Loading…</span>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </section>

        <section aria-label="Empty state" className="min-w-0 rounded-lg border border-border p-3">
          <div className="mb-2 flex items-center gap-2">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Empty
            </h3>
            <Badge variant="secondary" size="sm">
              No failures
            </Badge>
          </div>
          <p className="text-sm text-pretty text-muted-foreground">
            Nothing needs attention. New failures land here the moment an
            instance reports one.
          </p>
        </section>

        <section aria-label="Error state" className="min-w-0">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Error
          </h3>
          <Alert variant="error">
            <AlertTitle>Instance unreachable</AlertTitle>
            <AlertDescription>
              The last sync failed. Retry once the n8n instance responds.
            </AlertDescription>
          </Alert>
        </section>

        <section aria-label="Disabled state" className="min-w-0 rounded-lg border border-border p-3">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Disabled
          </h3>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button disabled>Approve selected</Button>
            <span className="text-xs text-muted-foreground">
              Select a failure first.
            </span>
          </div>
        </section>
      </CardPanel>
    </Card>
  );
}
