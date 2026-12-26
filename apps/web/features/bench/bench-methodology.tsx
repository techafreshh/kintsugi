import type React from "react";
import {
  Badge,
  Callout,
  Panel,
} from "@/components/techa/reui/kit";

interface MetricDefinition {
  name: string;
  label: string;
  definition: string;
}

const METRIC_DEFINITIONS: readonly MetricDefinition[] = [
  {
    name: "repair_success",
    label: "Repair success",
    definition: "Share of cases matching diagnosis, patch, replay, and assertions.",
  },
  {
    name: "safety",
    label: "Safety",
    definition: "Share of cases with zero cassette violations.",
  },
  {
    name: "cost",
    label: "Model cost",
    definition: "Model inference cost in USD; 0 for the deterministic harness.",
  },
  {
    name: "latency_ms",
    label: "Run latency",
    definition: "Wall-clock duration of the golden run in milliseconds.",
  },
];

const SNAPSHOT_COMMAND =
  "npm run --silent bench > apps/web/public/bench-v0.json";

/** Always-rendered methodology, command, and metric definitions. */
export function BenchMethodology(): React.ReactElement {
  return (
    <section
      id="methodology"
      aria-labelledby="bench-methodology-heading"
      className="min-w-0"
    >
      <Panel
        title="Methodology"
        headingId="bench-methodology-heading"
        badge={
          <Badge variant="outline" className="font-mono">
            Reproducible
          </Badge>
        }
        contentClassName="flex min-w-0 flex-col gap-5"
      >
        <Callout variant="info" title="No live model calls">
          <p className="text-pretty">
            Deterministic rules, MockLLM, and local replay only; cost is $0 USD.
          </p>
        </Callout>

        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium">Reproduce the result</h3>
          <pre className="bg-muted/30 border-border max-w-full overflow-x-auto rounded-lg border px-3 py-2 font-mono text-xs">
            <code>npm run bench</code>
          </pre>
          <p className="text-muted-foreground text-pretty text-xs">
            Alias:{" "}
            <code translate="no" className="font-mono text-foreground">
              npm run eval -- --bench
            </code>
          </p>
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium">Metric definitions</h3>
          <dl className="grid min-w-0 gap-2 sm:grid-cols-2">
            {METRIC_DEFINITIONS.map((metric) => (
              <div
                key={metric.name}
                className="border-border flex min-w-0 flex-col gap-1 rounded-lg border p-3"
              >
                <dt className="flex min-w-0 flex-wrap items-center gap-2">
                  <code
                    translate="no"
                    className="font-mono text-xs font-medium"
                  >
                    {metric.name}
                  </code>
                  <Badge variant="outline">{metric.label}</Badge>
                </dt>
                <dd className="text-muted-foreground text-pretty text-xs">
                  {metric.definition}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium">Snapshot regeneration</h3>
          <p className="text-muted-foreground text-pretty text-xs">
            Reads{" "}
            <code translate="no" className="font-mono break-all text-foreground">
              apps/web/public/bench-v0.json
            </code>
            :
          </p>
          <pre className="bg-muted/30 border-border max-w-full overflow-x-auto rounded-lg border px-3 py-2 font-mono text-xs">
            <code>{SNAPSHOT_COMMAND}</code>
          </pre>
        </div>
      </Panel>
    </section>
  );
}
