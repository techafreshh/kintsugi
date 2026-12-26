"use client";

/**
 * agent-activity-7 — adapted for Kintsugi (source: @techa/app-ui AgentActivity7).
 * Techa run-detail report: replay tabs, outcome/status badges, call counters,
 * duration timestamps, and the per-assertion result table.
 */
import { useState } from "react";
import type React from "react";
import type { TBadgeVariant } from "@/components/techa/kit";
import {
  TBadge,
  TCard,
  TTable,
  TTd,
  TTh,
  buttonClass,
} from "@/components/techa/kit";

export interface AgentActivity7Assertion {
  key: string;
  name: string;
  type: string;
  terminal: boolean;
  resultTone: TBadgeVariant;
  resultLabel: string;
  message: string;
}

export interface AgentActivity7Replay {
  id: string;
  outcomeLabel: string;
  outcomeTone: TBadgeVariant;
  showStatus: boolean;
  statusLabel: string;
  statusTone: TBadgeVariant;
  logsHref: string | null;
  mockedCalls: number;
  violations: number;
  durationText: string;
  runnerType: string | null;
  startedText: string;
  startedAt?: string;
  completedText: string;
  completedAt?: string;
  terminal: boolean;
  assertions: readonly AgentActivity7Assertion[];
}

export default function AgentActivity7({
  replays,
  replayCountLabel,
  action,
}: {
  replays: readonly AgentActivity7Replay[];
  replayCountLabel: string;
  action?: React.ReactNode;
}): React.ReactElement {
  const lastIndex = replays.length > 0 ? replays.length - 1 : 0;
  const [activeId, setActiveId] = useState<string | null>(
    replays.length > 0 ? replays[lastIndex].id : null,
  );
  const active =
    replays.find((replay) => replay.id === activeId) ??
    (replays.length > 0 ? replays[lastIndex] : null);

  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Replay report
          </h2>
          <TBadge variant="outline" className="font-mono">
            {replayCountLabel}
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Mocked replay proof with outcome, assertions, external-call counts,
          and violations.
        </p>
      </div>
      {action !== undefined && action !== null ? (
        <div className="border-b border-neutral-900/8 px-4 py-3 dark:border-neutral-100/8">
          {action}
        </div>
      ) : null}
      {replays.length === 0 || active === null ? (
        <div className="flex flex-col items-start gap-1.5 px-4 py-4">
          <TBadge variant="secondary">Empty</TBadge>
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            No replay has been recorded yet. Queue a replay to verify
            assertions and mock counts.
          </p>
        </div>
      ) : (
        <>
          <div
            role="tablist"
            aria-label="Replays"
            className="flex max-w-full items-center gap-1 overflow-x-auto border-b border-neutral-900/8 px-4 py-2 dark:border-neutral-100/8"
          >
            {replays.map((replay, index) => (
              <button
                key={replay.id}
                type="button"
                role="tab"
                aria-selected={active.id === replay.id}
                onClick={() => setActiveId(replay.id)}
                className={`h-8 shrink-0 cursor-pointer rounded-[var(--rb-r-sm,6px)] px-3 text-[14px]/[16px] font-[450] transition-colors duration-[120ms] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] ${
                  active.id === replay.id
                    ? "bg-neutral-900/9 text-neutral-900 dark:bg-neutral-100/9 dark:text-neutral-100"
                    : "text-neutral-900/66 hover:bg-neutral-900/5 hover:text-neutral-900 dark:text-neutral-100/66 dark:hover:bg-neutral-100/5 dark:hover:text-neutral-100"
                }`}
              >
                Replay {index + 1}
              </button>
            ))}
          </div>

          <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <TBadge variant={active.outcomeTone} className="font-mono">
                {active.outcomeLabel}
              </TBadge>
              {active.showStatus ? (
                <TBadge variant={active.statusTone} className="font-mono">
                  {active.statusLabel}
                </TBadge>
              ) : null}
              <TBadge
                variant="outline"
                className="max-w-full break-all font-mono whitespace-normal"
              >
                {active.id}
              </TBadge>
              {active.logsHref !== null ? (
                <a
                  href={active.logsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClass("outline", "sm")}
                >
                  View replay logs
                </a>
              ) : null}
            </div>

            <dl className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                  Mocked calls
                </dt>
                <dd className="font-mono text-[13px]/[18px] tabular-nums text-neutral-900 dark:text-neutral-100">
                  {active.mockedCalls}
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                  Violations
                </dt>
                <dd className="font-mono text-[13px]/[18px] tabular-nums text-neutral-900 dark:text-neutral-100">
                  {active.violations}
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                  Duration
                </dt>
                <dd className="font-mono text-[13px]/[18px] tabular-nums text-neutral-900 dark:text-neutral-100">
                  {active.durationText}
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                  Runner
                </dt>
                <dd className="font-mono text-[12px]/[16px] break-all text-neutral-900 dark:text-neutral-100">
                  {active.runnerType ?? "—"}
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                  Started
                </dt>
                <dd className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100">
                  <time dateTime={active.startedAt ?? undefined}>
                    {active.startedText}
                  </time>
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                  Completed
                </dt>
                <dd className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900 dark:text-neutral-100">
                  <time dateTime={active.completedAt ?? undefined}>
                    {active.completedText}
                  </time>
                </dd>
              </div>
            </dl>

            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="text-[14px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
                  Assertions
                </h3>
                <TBadge variant="outline" className="font-mono">
                  {active.assertions.length}
                </TBadge>
              </div>
              {!active.terminal ? (
                <p className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                  Assertions stay pending until this replay finishes.
                </p>
              ) : null}
              {active.assertions.length === 0 ? (
                <p className="rounded-[var(--rb-r-sm,6px)] border border-dashed border-neutral-900/12 bg-neutral-900/3 px-3 py-3 text-pretty text-[12px]/[16px] text-neutral-900/66 dark:border-neutral-100/14 dark:bg-neutral-100/3 dark:text-neutral-100/66">
                  No assertions were recorded for this replay.
                </p>
              ) : (
                <div className="min-w-0 overflow-hidden rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 dark:border-neutral-100/8">
                  <TTable aria-label="Replay assertions">
                    <thead>
                      <tr>
                        <TTh>Assertion</TTh>
                        <TTh className="hidden sm:table-cell">Type</TTh>
                        <TTh>Result</TTh>
                        <TTh>Message</TTh>
                      </tr>
                    </thead>
                    <tbody>
                      {active.assertions.map((assertion) => (
                        <tr key={assertion.key} className="align-top">
                          <TTd className="font-mono text-[12px]/[16px] break-words whitespace-normal">
                            {assertion.name}
                          </TTd>
                          <TTd className="hidden font-mono text-[12px]/[16px] break-all text-neutral-900/66 whitespace-normal sm:table-cell dark:text-neutral-100/66">
                            {assertion.type}
                          </TTd>
                          <TTd className="whitespace-nowrap">
                            {assertion.terminal ? (
                              <TBadge
                                variant={assertion.resultTone}
                                className="font-mono"
                              >
                                {assertion.resultLabel}
                              </TBadge>
                            ) : (
                              <TBadge variant="secondary" className="font-mono">
                                pending
                              </TBadge>
                            )}
                          </TTd>
                          <TTd className="text-[12px]/[16px] break-words text-neutral-900/66 whitespace-normal dark:text-neutral-100/66">
                            {assertion.message}
                          </TTd>
                        </tr>
                      ))}
                    </tbody>
                  </TTable>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </TCard>
  );
}
