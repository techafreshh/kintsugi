import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";

/** Shared empty-state page body for nav destinations without feature screens yet. */
export function SectionPlaceholder({
  title,
  description,
  emptyCopy,
}: {
  title: string;
  description: string;
  emptyCopy: string;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="min-w-0">
        <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          {title}
        </h1>
        <p className="mt-1 max-w-2xl text-pretty text-sm text-muted-foreground">
          {description}
        </p>
      </div>
      <Card className="min-w-0">
        <CardHeader>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle render={<h2 />} className="text-base">
              {title}
            </CardTitle>
            <Badge variant="secondary" size="sm">
              Empty
            </Badge>
          </div>
          <CardDescription className="text-pretty">{emptyCopy}</CardDescription>
        </CardHeader>
        <CardPanel className="pt-0">
          <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-4 text-xs text-muted-foreground">
            No records yet. This workspace section lights up once connected
            instances report data.
          </p>
        </CardPanel>
      </Card>
    </div>
  );
}
