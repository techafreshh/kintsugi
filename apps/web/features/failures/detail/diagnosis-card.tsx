import type React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { SectionEmptyState } from "./detail-states";
import { formatConfidence } from "./format";
import type { FailureDetailDiagnosis } from "./types";

function DiagnosisMeta({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

/** Diagnosis card: root cause, metadata, refusal notice, and resolved evidence. */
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
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Diagnosis
          </CardTitle>
          {diagnosis?.failureClass !== null &&
          diagnosis?.failureClass !== undefined ? (
            <Badge
              variant="outline"
              size="sm"
              className="max-w-full whitespace-normal break-all font-mono"
            >
              {diagnosis.failureClass}
            </Badge>
          ) : null}
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {evidence.length} evidence
          </Badge>
        </div>
        <CardDescription className="text-pretty break-words">
          {diagnosis?.summary ??
            "Root cause, rule hits, and exact evidence pointers for this failure."}
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-0 p-0">
        {refusalReason !== null ? (
          <div className="border-b border-border p-4 sm:p-6">
            <Alert variant="warning" className="min-w-0">
              <AlertTitle>Patch refused</AlertTitle>
              <AlertDescription>
                <p className="whitespace-pre-wrap break-words text-pretty">
                  {refusalReason}
                </p>
              </AlertDescription>
            </Alert>
          </div>
        ) : null}

        {diagnosis === null ? (
          <SectionEmptyState message="No diagnosis yet. Kintsugi records root cause, rule hits, and evidence after diagnosis runs." />
        ) : (
          <>
            <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
              {diagnosis.rootCause !== null ? (
                <div className="min-w-0">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    Root cause
                  </h3>
                  <p className="mt-1 whitespace-pre-wrap break-words text-pretty text-sm text-foreground">
                    {diagnosis.rootCause}
                  </p>
                </div>
              ) : null}
              {diagnosis.recommendedFix !== null ? (
                <div className="min-w-0">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    Recommended fix
                  </h3>
                  <p className="mt-1 whitespace-pre-wrap break-words text-pretty text-sm text-foreground">
                    {diagnosis.recommendedFix}
                  </p>
                </div>
              ) : null}

              <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <DiagnosisMeta label="Confidence">
                  <span className="font-mono text-xs tabular-nums">
                    {formatConfidence(diagnosis.confidence)}
                  </span>
                </DiagnosisMeta>
                <DiagnosisMeta label="Model">
                  <span className="break-all font-mono text-xs">
                    {diagnosis.model ?? "—"}
                  </span>
                </DiagnosisMeta>
                <DiagnosisMeta label="Mode">
                  <span className="break-all font-mono text-xs">
                    {diagnosis.mode ?? "—"}
                  </span>
                </DiagnosisMeta>
                <DiagnosisMeta label="Affected nodes">
                  <span className="break-words font-mono text-xs">
                    {affectedNodes.length === 0
                      ? "—"
                      : affectedNodes.join(", ")}
                  </span>
                </DiagnosisMeta>
                <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                  <dt className="text-xs font-medium text-muted-foreground">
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
                          size="sm"
                          className="max-w-full whitespace-normal break-all font-mono"
                        >
                          {hit}
                        </Badge>
                      ))
                    )}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="border-t border-border p-4 sm:p-6">
              <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-foreground">
                  Evidence
                </h3>
                <Badge
                  variant="outline"
                  size="sm"
                  className="font-mono tabular-nums"
                >
                  {evidence.length}
                </Badge>
              </div>
              {evidence.length === 0 ? (
                <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-3 text-pretty text-xs text-muted-foreground">
                  No evidence pointers recorded for this diagnosis.
                </p>
              ) : (
                <ul className="flex min-w-0 flex-col gap-2">
                  {evidence.map((pointer, index) => (
                    <li
                      key={`${pointer.kind}-${pointer.path}-${index}`}
                      className="min-w-0 rounded-lg border border-border bg-muted/20 p-3"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Badge
                          variant="outline"
                          size="sm"
                          className="max-w-full whitespace-normal break-all font-mono"
                        >
                          {pointer.kind}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          Node
                        </span>
                        <span className="min-w-0 break-all font-mono text-xs text-foreground">
                          {pointer.node ?? "—"}
                        </span>
                      </div>
                      <dl className="mt-2.5 grid min-w-0 grid-cols-1 gap-2">
                        <div className="min-w-0">
                          <dt className="text-xs font-medium text-muted-foreground">
                            Path
                          </dt>
                          <dd className="mt-0.5 break-all font-mono text-xs text-foreground">
                            {pointer.path === "" ? "—" : pointer.path}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-xs font-medium text-muted-foreground">
                            Quote
                          </dt>
                          <dd className="mt-0.5 whitespace-pre-wrap break-words font-mono text-xs text-foreground">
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
      </CardPanel>
    </Card>
  );
}
