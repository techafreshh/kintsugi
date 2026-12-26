import type React from "react";
import Faq1 from "@/components/techa/blocks/faq/Faq1";
import { TAlert, TBadge, TCard } from "@/components/techa/kit";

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
      <TCard>
        <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2
              id="bench-methodology-heading"
              className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100"
            >
              Methodology
            </h2>
            <TBadge variant="outline" className="font-mono">
              Reproducible
            </TBadge>
          </div>
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            WorkflowBench v0 runs the versioned golden dataset through the same
            deterministic eval harness used by CI and reports four public
            metrics for the Kintsugi pipeline.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-5 px-4 py-3.5">
          <TAlert variant="info" title="No live model calls">
            <p className="text-pretty">
              The run uses deterministic diagnosis rules, the explicit MockLLM
              fallback, deterministic patch planning, and local replay with
              cassette-backed mocks. It makes no live LLM provider, n8n,
              Docker, or external network calls, so model cost is always $0
              USD.
            </p>
          </TAlert>

          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="text-[14px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
              Reproduce the result
            </h3>
            <p className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              Run the golden eval with the bench flag to print one stable JSON
              summary:
            </p>
            <pre className="max-w-full overflow-x-auto rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/3 px-3 py-2 font-mono text-[12px]/[16px] text-neutral-900 dark:border-neutral-100/8 dark:bg-neutral-100/3 dark:text-neutral-100">
              <code>npm run bench</code>
            </pre>
            <p className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              The same summary is available through{" "}
              <code translate="no" className="font-mono text-neutral-900 dark:text-neutral-100">
                npm run eval -- --bench
              </code>
              . A completed run exits 0 even when the threshold gate fails; the{" "}
              <code translate="no" className="font-mono text-neutral-900 dark:text-neutral-100">
                ok
              </code>{" "}
              field reports the threshold status and invalid datasets or
              arguments exit 1.
            </p>
          </div>

          <Faq1
            title="Metric definitions"
            headingLevel="h3"
            items={METRIC_DEFINITIONS.map((metric) => ({
              key: metric.name,
              question: metric.name,
              monoQuestion: true,
              answer: `${metric.label}: ${metric.definition}`,
            }))}
          />

          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="text-[14px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
              Snapshot regeneration
            </h3>
            <p className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              This public page reads the committed snapshot{" "}
              <code
                translate="no"
                className="font-mono break-all text-neutral-900 dark:text-neutral-100"
              >
                apps/web/public/bench-v0.json
              </code>{" "}
              without a session or database. After changing the golden dataset
              or eval logic, regenerate the snapshot and rebuild the web export:
            </p>
            <pre className="max-w-full overflow-x-auto rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/3 px-3 py-2 font-mono text-[12px]/[16px] text-neutral-900 dark:border-neutral-100/8 dark:bg-neutral-100/3 dark:text-neutral-100">
              <code>{SNAPSHOT_COMMAND}</code>
            </pre>
          </div>
        </div>
      </TCard>
    </section>
  );
}
