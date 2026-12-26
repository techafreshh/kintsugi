import type React from "react";
import AppDialog6 from "@/components/techa/app-ui/app-dialog/AppDialog6";
import ToolCalls1 from "@/components/techa/app-ui/tool-calls/ToolCalls1";
import { TAlert, TBadge, TCard } from "@/components/techa/kit";
import { formatConfidence } from "./format";
import type { FailureDetailDiagnosis } from "./types";

/** Diagnosis card (Teacha `ToolCalls1` metadata grid + `AppDialog6` evidence list). */
export function DiagnosisCard({
  diagnosis,
  refusalReason,
}: {
  diagnosis: FailureDetailDiagnosis | null;
  refusalReason: string | null;
}): React.ReactElement {
  const evidence = diagnosis?.evidence ?? [];
  const ruleHits = diagnosis?.ruleHits ?? [];
  const affectedNodes = diagnosis?.affectedNodes ?? [];

  const metaItems =
    diagnosis === null
      ? []
      : [
          {
            key: "confidence",
            label: "Confidence",
            value: (
              <span className="font-mono text-[12px]/[16px] tabular-nums">
                {formatConfidence(diagnosis.confidence)}
              </span>
            ),
          },
          {
            key: "model",
            label: "Model",
            value: (
              <span className="font-mono text-[12px]/[16px] break-all">
                {diagnosis.model ?? "—"}
              </span>
            ),
          },
          {
            key: "mode",
            label: "Mode",
            value: (
              <span className="font-mono text-[12px]/[16px] break-all">
                {diagnosis.mode ?? "—"}
              </span>
            ),
          },
          {
            key: "affected-nodes",
            label: "Affected nodes",
            value: (
              <span className="font-mono text-[12px]/[16px] break-words">
                {affectedNodes.length === 0
                  ? "—"
                  : affectedNodes.join(", ")}
              </span>
            ),
          },
          {
            key: "rule-hits",
            label: "Rule hits",
            className: "sm:col-span-2",
            value: (
              <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                {ruleHits.length === 0 ? (
                  <span className="font-mono text-[12px]/[16px]">—</span>
                ) : (
                  ruleHits.map((hit) => (
                    <TBadge
                      key={hit}
                      variant="secondary"
                      className="max-w-full break-all font-mono whitespace-normal"
                    >
                      {hit}
                    </TBadge>
                  ))
                )}
              </span>
            ),
          },
        ];

  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Diagnosis
          </h2>
          {diagnosis?.failureClass !== null &&
          diagnosis?.failureClass !== undefined ? (
            <TBadge
              variant="outline"
              className="max-w-full break-all font-mono whitespace-normal"
            >
              {diagnosis.failureClass}
            </TBadge>
          ) : null}
          <TBadge variant="outline" className="font-mono">
            {evidence.length} evidence
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] break-words text-neutral-900/66 dark:text-neutral-100/66">
          {diagnosis?.summary ??
            "Root cause, rule hits, and exact evidence pointers for this failure."}
        </p>
      </div>

      <div className="flex min-w-0 flex-col">
        {refusalReason !== null ? (
          <div className="border-b border-neutral-900/8 p-4 dark:border-neutral-100/8">
            <TAlert variant="warning" title="Patch refused">
              <p className="text-pretty break-words whitespace-pre-wrap">
                {refusalReason}
              </p>
            </TAlert>
          </div>
        ) : null}

        {diagnosis === null ? (
          <div className="flex flex-col items-start gap-1.5 p-4">
            <TBadge variant="secondary">Empty</TBadge>
            <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
              No diagnosis yet. Kintsugi records root cause, rule hits, and
              evidence after diagnosis runs.
            </p>
          </div>
        ) : (
          <>
            <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
              {diagnosis.rootCause !== null ? (
                <div className="min-w-0">
                  <h3 className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Root cause
                  </h3>
                  <p className="mt-1 text-pretty text-[13px]/[18px] break-words whitespace-pre-wrap text-neutral-900 dark:text-neutral-100">
                    {diagnosis.rootCause}
                  </p>
                </div>
              ) : null}
              {diagnosis.recommendedFix !== null ? (
                <div className="min-w-0">
                  <h3 className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Recommended fix
                  </h3>
                  <p className="mt-1 text-pretty text-[13px]/[18px] break-words whitespace-pre-wrap text-neutral-900 dark:text-neutral-100">
                    {diagnosis.recommendedFix}
                  </p>
                </div>
              ) : null}
              <ToolCalls1 items={metaItems} />
            </div>

            <div className="border-t border-neutral-900/8 p-4 dark:border-neutral-100/8">
              <AppDialog6 evidence={evidence} />
            </div>
          </>
        )}
      </div>
    </TCard>
  );
}
