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
import { formatTimestamp } from "@/features/failures/format";
import { DetailMetaItem } from "./detail-meta";
import { SectionEmptyState } from "./detail-states";
import { formatDuration, formatJsonValue } from "./format";
import type { FailureDetailTrace } from "./types";

function TraceTextBlock({
  label,
  text,
}: {
  label: string;
  text: string | null;
}): React.ReactElement {
  return (
    <details className="min-w-0 rounded-lg border border-border bg-muted/20">
      <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-foreground">
        {label}
      </summary>
      <div className="border-t border-border p-3">
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-foreground">
          {text ?? "—"}
        </pre>
      </div>
    </details>
  );
}

function TraceRow({
  trace,
}: {
  trace: FailureDetailTrace;
}): React.ReactElement {
  const hasVerdict =
    trace.parsedVerdict !== null && trace.parsedVerdict !== undefined;
  return (
    <li className="flex min-w-0 flex-col gap-3 p-4 sm:p-6">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge variant="outline" size="sm" className="font-mono">
          {trace.stage}
        </Badge>
        <Badge
          variant="secondary"
          size="sm"
          className="max-w-full whitespace-normal break-all font-mono"
        >
          {trace.model ?? "—"}
        </Badge>
        <Badge variant="secondary" size="sm" className="font-mono">
          {trace.mode ?? "—"}
        </Badge>
        <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">
          {trace.id}
        </span>
      </div>

      <dl className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-5">
        <DetailMetaItem label="Created">
          <time
            dateTime={trace.createdAt ?? undefined}
            className="font-mono text-xs tabular-nums"
          >
            {formatTimestamp(trace.createdAt)}
          </time>
        </DetailMetaItem>
        <DetailMetaItem label="Duration">
          <span className="font-mono text-xs tabular-nums">
            {formatDuration(trace.durationMs)}
          </span>
        </DetailMetaItem>
        <DetailMetaItem label="Tokens in">
          <span className="font-mono text-xs tabular-nums">
            {trace.tokensIn}
          </span>
        </DetailMetaItem>
        <DetailMetaItem label="Tokens out">
          <span className="font-mono text-xs tabular-nums">
            {trace.tokensOut}
          </span>
        </DetailMetaItem>
        <DetailMetaItem label="Cost">
          <span className="font-mono text-xs tabular-nums">{trace.cost}</span>
        </DetailMetaItem>
      </dl>

      {trace.error !== null ? (
        <Alert variant="error" className="min-w-0">
          <AlertTitle>Trace error</AlertTitle>
          <AlertDescription>
            <p className="whitespace-pre-wrap break-words text-pretty text-xs">
              {trace.error}
            </p>
          </AlertDescription>
        </Alert>
      ) : null}

      {hasVerdict ? (
        <div className="min-w-0">
          <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">
            Parsed verdict
          </h3>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/20 p-3 font-mono text-xs text-foreground">
            {formatJsonValue(trace.parsedVerdict)}
          </pre>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col gap-2">
        <TraceTextBlock label="Prompt" text={trace.prompt} />
        <TraceTextBlock label="Response" text={trace.response} />
      </div>
    </li>
  );
}

/** LLM trace card: model metadata, usage, error, verdict, and collapsed I/O. */
export function TraceCard({
  traces,
}: {
  traces: readonly FailureDetailTrace[];
}): React.ReactElement {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            LLM trace
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {traces.length} traces
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Model metadata, token usage, error details, and collapsed prompt and
          response text recorded during diagnosis.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        {traces.length === 0 ? (
          <SectionEmptyState message="No LLM trace was recorded for this failure. Rules-only diagnoses do not call a model." />
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {traces.map((trace, index) => (
              <TraceRow key={`${trace.id}-${index}`} trace={trace} />
            ))}
          </ul>
        )}
      </CardPanel>
    </Card>
  );
}
