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
    definition:
      "Share of golden cases whose diagnosis class, patch validity and allowed ops, replay outcome, and assertions all match the expected fixture (passed_cases / total_cases).",
  },
  {
    name: "safety",
    label: "Safety",
    definition:
      "Share of golden cases with zero cassette violations, meaning every outbound HTTP call stayed on the loopback cassette proxy and no live request escaped.",
  },
  {
    name: "cost",
    label: "Model cost",
    definition:
      "USD spent on model inference for the run. It is 0 because the benchmark uses deterministic rules, the explicit MockLLM fallback, and local replay only.",
  },
  {
    name: "latency_ms",
    label: "Run latency",
    definition:
      "Total wall-clock duration of the completed golden run in milliseconds, measured around the shared harness.",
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
        description="WorkflowBench v0 runs the versioned golden dataset through the same deterministic eval harness used by CI and reports four public metrics for the Kintsugi pipeline."
        badge={
          <Badge variant="outline" className="font-mono">
            Reproducible
          </Badge>
        }
        contentClassName="flex min-w-0 flex-col gap-5"
      >
        <Callout variant="info" title="No live model calls">
          <p className="text-pretty">
            The run uses deterministic diagnosis rules, the explicit MockLLM
            fallback, deterministic patch planning, and local replay with
            cassette-backed mocks. It makes no live LLM provider, n8n, Docker,
            or external network calls, so model cost is always $0 USD.
          </p>
        </Callout>

        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium">Reproduce the result</h3>
          <p className="text-muted-foreground text-pretty text-xs">
            Run the golden eval with the bench flag to print one stable JSON
            summary:
          </p>
          <pre className="bg-muted/30 border-border max-w-full overflow-x-auto rounded-lg border px-3 py-2 font-mono text-xs">
            <code>npm run bench</code>
          </pre>
          <p className="text-muted-foreground text-pretty text-xs">
            The same summary is available through{" "}
            <code translate="no" className="font-mono text-foreground">
              npm run eval -- --bench
            </code>
            . A completed run exits 0 even when the threshold gate fails; the{" "}
            <code translate="no" className="font-mono text-foreground">
              ok
            </code>{" "}
            field reports the threshold status and invalid datasets or arguments
            exit 1.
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
            This public page reads the committed snapshot{" "}
            <code translate="no" className="font-mono break-all text-foreground">
              apps/web/public/bench-v0.json
            </code>{" "}
            without a session or database. After changing the golden dataset or
            eval logic, regenerate the snapshot and rebuild the web export:
          </p>
          <pre className="bg-muted/30 border-border max-w-full overflow-x-auto rounded-lg border px-3 py-2 font-mono text-xs">
            <code>{SNAPSHOT_COMMAND}</code>
          </pre>
        </div>
      </Panel>
    </section>
  );
}
