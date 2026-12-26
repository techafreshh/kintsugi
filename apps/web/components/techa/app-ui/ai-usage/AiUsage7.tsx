"use client";

/**
 * ai-usage-7 — adapted for Kintsugi (source: @techa/app-ui AiUsage7).
 * Techa request-log detail rows, reused for LLM traces: model/mode badges,
 * usage dl, error alert, parsed verdict, and collapsed prompt/response.
 */
import type React from "react";
import { TAlert, TBadge, TCard } from "@/components/techa/kit";

export interface AiUsage7Trace {
  key: string;
  id: string;
  stage: string;
  model: string | null;
  mode: string | null;
  createdText: string;
  createdAt?: string;
  durationText: string;
  tokensIn: number;
  tokensOut: number;
  cost: string;
  error: string | null;
  parsedVerdictText: string | null;
  prompt: string | null;
  response: string | null;
}

function TextBlock({
  label,
  text,
}: {
  label: string;
  text: string | null;
}): React.ReactElement {
  return (
    <details className="min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/2 dark:border-neutral-100/8 dark:bg-neutral-100/2">
      <summary className="cursor-pointer px-3 py-2 text-[12px]/[16px] font-[450] text-neutral-900 select-none dark:text-neutral-100">
        {label}
      </summary>
      <div className="border-t border-neutral-900/8 p-3 dark:border-neutral-100/8">
        <pre className="max-h-96 overflow-auto font-mono text-[12px]/[16px] break-words whitespace-pre-wrap text-neutral-900 dark:text-neutral-100">
          {text ?? "—"}
        </pre>
      </div>
    </details>
  );
}

export default function AiUsage7({
  traces,
}: {
  traces: readonly AiUsage7Trace[];
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            LLM trace
          </h2>
          <TBadge variant="outline" className="font-mono">
            {traces.length} traces
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Model metadata, token usage, error details, and collapsed prompt and
          response text recorded during diagnosis.
        </p>
      </div>
      {traces.length === 0 ? (
        <div className="flex flex-col items-start gap-1.5 px-4 py-4">
          <TBadge variant="secondary">Empty</TBadge>
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            No LLM trace was recorded for this failure. Rules-only diagnoses do
            not call a model.
          </p>
        </div>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-neutral-900/8 dark:divide-neutral-100/8">
          {traces.map((trace) => (
            <li key={trace.key} className="flex min-w-0 flex-col gap-3 p-4 sm:p-6">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <TBadge variant="outline" className="font-mono">
                  {trace.stage}
                </TBadge>
                <TBadge variant="secondary" className="max-w-full break-all font-mono whitespace-normal">
                  {trace.model ?? "—"}
                </TBadge>
                <TBadge variant="secondary" className="font-mono">
                  {trace.mode ?? "—"}
                </TBadge>
                <span className="min-w-0 font-mono text-[12px]/[16px] break-all text-neutral-900/66 dark:text-neutral-100/66">
                  {trace.id}
                </span>
              </div>

              <dl className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Created
                  </dt>
                  <dd className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100">
                    <time dateTime={trace.createdAt ?? undefined}>
                      {trace.createdText}
                    </time>
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Duration
                  </dt>
                  <dd className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100">
                    {trace.durationText}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Tokens in
                  </dt>
                  <dd className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100">
                    {trace.tokensIn}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Tokens out
                  </dt>
                  <dd className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100">
                    {trace.tokensOut}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Cost
                  </dt>
                  <dd className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100">
                    {trace.cost}
                  </dd>
                </div>
              </dl>

              {trace.error !== null ? (
                <TAlert variant="error" title="Trace error">
                  <p className="text-pretty text-[12px]/[16px] break-words whitespace-pre-wrap">
                    {trace.error}
                  </p>
                </TAlert>
              ) : null}

              {trace.parsedVerdictText !== null ? (
                <div className="min-w-0">
                  <h3 className="mb-1.5 text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Parsed verdict
                  </h3>
                  <pre className="max-h-96 overflow-auto rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/2 p-3 font-mono text-[12px]/[16px] break-words whitespace-pre-wrap text-neutral-900 dark:border-neutral-100/8 dark:bg-neutral-100/2 dark:text-neutral-100">
                    {trace.parsedVerdictText}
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
    </TCard>
  );
}
