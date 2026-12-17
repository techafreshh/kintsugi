import type React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { StateFoundation } from "./state-foundation";

interface KpiCardProps {
  label: string;
  value: string;
  hint: string;
}

/** KPI card: label above, monospace value (execution data), quiet hint below. */
function KpiCard({ label, value, hint }: KpiCardProps): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader className="gap-1 p-4">
        <CardDescription className="text-xs uppercase tracking-wide">
          {label}
        </CardDescription>
        <div className="font-mono text-2xl font-semibold tabular-nums text-foreground">
          {value}
        </div>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardHeader>
    </Card>
  );
}

/** Inbox-first Overview: failures needing attention come before metrics. */
export function OverviewPage(): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 flex-col gap-1">
        <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          Overview
        </h1>
        <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
          Repair inbox for connected n8n instances. Failures awaiting a human
          appear first; every automated decision is auditable.
        </p>
      </header>

      <section
        aria-label="Failure inbox"
        className="min-w-0"
      >
        <Card className="min-w-0">
          <CardHeader>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <CardTitle render={<h2 />} className="text-base">
                Failure inbox
              </CardTitle>
              <Badge variant="secondary" size="sm">
                Empty
              </Badge>
            </div>
            <CardDescription className="text-pretty">
              No failures waiting. New breaks from your instances land here
              with a diagnosis, verification result, and a recommended tier.
            </CardDescription>
          </CardHeader>
          <CardPanel className="flex flex-col gap-3 pt-0">
            <div className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-5 text-center">
              <p className="text-pretty text-sm text-muted-foreground">
                The inbox is empty. Connect an instance to start receiving
                failures.
              </p>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button disabled size="sm">
                Approve selected
              </Button>
              <span className="text-xs text-muted-foreground">
                Select a failure to approve it.
              </span>
            </div>
          </CardPanel>
        </Card>
      </section>

      <section
        aria-label="Key metrics"
        className="grid min-w-0 gap-3 sm:grid-cols-3"
      >
        <KpiCard label="Open failures" value="0" hint="Awaiting triage or approval" />
        <KpiCard label="Auto-promoted" value="0" hint="Verified and promoted" />
        <KpiCard label="Connected instances" value="0" hint="Reporting over webhook" />
      </section>

      <StateFoundation />
    </div>
  );
}
