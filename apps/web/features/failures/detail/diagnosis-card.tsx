import type React from "react";
import {
  Badge,
  Callout,
  Panel,
} from "@/components/techa/reui/kit";
import { DetailMetaItem } from "./detail-meta";
import { formatConfidence } from "./format";
import type { FailureDetailDiagnosis } from "./types";

/** Diagnosis card: failure class, root cause, metadata grid, and evidence pointers. */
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

  return (
    <Panel
      title="Diagnosis"
      description={
        diagnosis?.summary ??
        "Root cause, rule hits, and exact evidence pointers for this failure."
      }
      badge={
        <>
          {diagnosis?.failureClass !== null &&
          diagnosis?.failureClass !== undefined ? (
            <Badge
              variant="outline"
              className="max-w-full font-mono break-all whitespace-normal"
            >
              {diagnosis.failureClass}
            </Badge>
          ) : null}
          <Badge variant="outline" className="font-mono">
            {evidence.length} evidence
          </Badge>
        </>
      }
      contentClassName="flex min-w-0 flex-col gap-4"
    >
      {refusalReason !== null ? (
        <Callout variant="warning" title="Patch refused">
          <p className="text-pretty break-words whitespace-pre-wrap">
            {refusalReason}
          </p>
        </Callout>
      ) : null}

      {diagnosis === null ? (
        <div className="flex flex-col items-start gap-1.5">
          <Badge variant="secondary">Empty</Badge>
          <p className="text-muted-foreground text-pretty text-sm">
            No diagnosis yet. Kintsugi records root cause, rule hits, and
            evidence after diagnosis runs.
          </p>
        </div>
      ) : (
        <>
          {diagnosis.rootCause !== null ? (
            <div className="min-w-0">
              <h3 className="text-muted-foreground text-xs font-medium">
                Root cause
              </h3>
              <p className="mt-1 text-pretty text-sm break-words whitespace-pre-wrap">
                {diagnosis.rootCause}
              </p>
            </div>
          ) : null}
          {diagnosis.recommendedFix !== null ? (
            <div className="min-w-0">
              <h3 className="text-muted-foreground text-xs font-medium">
                Recommended fix
              </h3>
              <p className="mt-1 text-pretty text-sm break-words whitespace-pre-wrap">
                {diagnosis.recommendedFix}
              </p>
            </div>
          ) : null}

          <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <DetailMetaItem label="Confidence">
              <span className="font-mono text-xs tabular-nums">
                {formatConfidence(diagnosis.confidence)}
              </span>
            </DetailMetaItem>
            <DetailMetaItem label="Model">
              <span className="font-mono text-xs break-all">
                {diagnosis.model ?? "—"}
              </span>
            </DetailMetaItem>
            <DetailMetaItem label="Mode">
              <span className="font-mono text-xs break-all">
                {diagnosis.mode ?? "—"}
              </span>
            </DetailMetaItem>
            <DetailMetaItem label="Affected nodes">
              <span className="font-mono text-xs break-words">
                {affectedNodes.length === 0 ? "—" : affectedNodes.join(", ")}
              </span>
            </DetailMetaItem>
            <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
              <dt className="text-muted-foreground text-xs font-medium">
                Rule hits
              </dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-1.5">
                {ruleHits.length === 0 ? (
                  <span className="font-mono text-xs">—</span>
                ) : (
                  ruleHits.map((hit) => (
                    <Badge
                      key={hit}
                      variant="secondary"
                      className="max-w-full font-mono break-all whitespace-normal"
                    >
                      {hit}
                    </Badge>
                  ))
                )}
              </dd>
            </div>
          </dl>

          <div className="border-border min-w-0 border-t pt-4">
            <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
              <h3 className="text-sm font-medium">Evidence</h3>
              <Badge variant="outline" className="font-mono">
                {evidence.length}
              </Badge>
            </div>
            {evidence.length === 0 ? (
              <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-3 text-pretty text-xs">
                No evidence pointers recorded for this diagnosis.
              </p>
            ) : (
              <ul className="flex min-w-0 flex-col gap-2">
                {evidence.map((pointer, index) => (
                  <li
                    key={`${pointer.kind}-${pointer.path}-${index}`}
                    className="bg-muted/30 border-border min-w-0 rounded-lg border p-3"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge
                        variant="outline"
                        className="max-w-full font-mono break-all"
                      >
                        {pointer.kind}
                      </Badge>
                      <span className="text-muted-foreground text-xs">Node</span>
                      <span className="min-w-0 font-mono text-xs break-all">
                        {pointer.node ?? "—"}
                      </span>
                    </div>
                    <dl className="mt-2.5 grid min-w-0 grid-cols-1 gap-2">
                      <div className="min-w-0">
                        <dt className="text-muted-foreground text-xs font-medium">
                          Path
                        </dt>
                        <dd className="mt-0.5 font-mono text-xs break-all">
                          {pointer.path === "" ? "—" : pointer.path}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-muted-foreground text-xs font-medium">
                          Quote
                        </dt>
                        <dd className="mt-0.5 font-mono text-xs break-words whitespace-pre-wrap">
                          {pointer.quote === "" ? "—" : pointer.quote}
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
