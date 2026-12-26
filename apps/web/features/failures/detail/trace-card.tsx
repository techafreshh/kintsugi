import type React from "react";
import {
  Badge,
  Callout,
  Panel,
} from "@/components/techa/reui/kit";
import { formatTimestamp } from "@/features/failures/format";
import { formatDuration, formatJsonValue } from "./format";
import type { FailureDetailTrace } from "./types";

function TextBlock({
  label,
  text,
}: {
  label: string;
  text: string | null;
}): React.ReactElement {
  return (
    <details className="bg-muted/30 border-border min-w-0 rounded-lg border">
      <summary className="cursor-pointer px-3 py-2 text-xs font-medium select-none">
        {label}
      </summary>
      <div className="border-border border-t p-3">
        <pre className="max-h-96 overflow-auto font-mono text-xs break-words whitespace-pre-wrap">
          {text ?? "—"}
        </pre>
      </div>
    </details>
  );
}

/** LLM trace card adapted from ReUI `AgentActivity1`: metadata, verdict, prompt/response. */
export function TraceCard({
  traces,
}: {
  traces: readonly FailureDetailTrace[];
}): React.ReactElement {
  return (
    <Panel
      title="LLM trace"
      description="Model metadata, token usage, error details, and collapsed prompt and response text recorded during diagnosis."
      badge={
        <Badge variant="outline" className="font-mono">
          {traces.length} traces
        </Badge>
      }
      contentClassName="px-0"
    >
      {traces.length === 0 ? (
        <div className="flex flex-col items-start gap-1.5 px-(--card-spacing)">
          <Badge variant="secondary">Empty</Badge>
          <p className="text-muted-foreground text-pretty text-sm">
            No LLM trace was recorded for this failure. Rules-only diagnoses do
            not call a model.
          </p>
        </div>
      ) : (
        <ul className="divide-border flex min-w-0 flex-col divide-y">
          {traces.map((trace) => (
            <li
              key={trace.id}
              className="flex min-w-0 flex-col gap-3 px-(--card-spacing) py-4"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Badge variant="outline" className="font-mono">
                  {trace.stage}
                </Badge>
                <Badge
                  variant="secondary"
                  className="max-w-full font-mono break-all whitespace-normal"
                >
                  {trace.model ?? "—"}
                </Badge>
                <Badge variant="secondary" className="font-mono">
                  {trace.mode ?? "—"}
                </Badge>
                <span className="text-muted-foreground min-w-0 font-mono text-xs break-all">
                  {trace.id}
                </span>
              </div>

              <dl className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-muted-foreground text-xs font-medium">
                    Created
                  </dt>
                  <dd className="font-mono text-xs tabular-nums">
                    <time dateTime={trace.createdAt ?? undefined}>
                      {formatTimestamp(trace.createdAt)}
                    </time>
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-muted-foreground text-xs font-medium">
                    Duration
                  </dt>
                  <dd className="font-mono text-xs tabular-nums">
                    {formatDuration(trace.durationMs)}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-muted-foreground text-xs font-medium">
                    Tokens in
                  </dt>
                  <dd className="font-mono text-xs tabular-nums">
                    {trace.tokensIn}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-muted-foreground text-xs font-medium">
                    Tokens out
                  </dt>
                  <dd className="font-mono text-xs tabular-nums">
                    {trace.tokensOut}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-muted-foreground text-xs font-medium">
                    Cost
                  </dt>
                  <dd className="font-mono text-xs tabular-nums">
                    {String(trace.cost)}
                  </dd>
                </div>
              </dl>

              {trace.error !== null ? (
                <Callout variant="error" title="Trace error">
                  <p className="text-pretty text-xs break-words whitespace-pre-wrap">
                    {trace.error}
                  </p>
                </Callout>
              ) : null}

              {trace.parsedVerdict !== null &&
              trace.parsedVerdict !== undefined ? (
                <div className="min-w-0">
                  <h3 className="text-muted-foreground mb-1.5 text-xs font-medium">
                    Parsed verdict
                  </h3>
                  <pre className="bg-muted/30 border-border max-h-96 overflow-auto rounded-lg border p-3 font-mono text-xs break-words whitespace-pre-wrap">
                    {formatJsonValue(trace.parsedVerdict)}
                  </pre>
                </div>
              ) : null}

              <div className="flex min-w-0 flex-col gap-2">
                <TextBlock label="Prompt" text={trace.prompt} />
                <TextBlock label="Response" text={trace.response} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
