"use client";

/**
 * data-table-4 — adapted for Kintsugi (source: @techa/app-ui DataTable4).
 * Techa audit table chrome: card header with count badge, scrollable wide
 * table (action, target, actor, timestamp, hash chain cell), and empty text.
 */
import type React from "react";
import { TBadge, TCard, TTable, TTd, TTh } from "@/components/techa/kit";

export interface DataTable4Row {
  key: string;
  action: string;
  target: string;
  actor: string;
  createdAt?: string;
  createdText: string;
  hash: string;
  prevHash: string;
  beforeHash: string;
  afterHash: string;
  hashTitle: string;
  prevTitle: string;
  stateTitle: string;
}

export default function DataTable4({
  rows,
  countLabel,
}: {
  rows: readonly DataTable4Row[];
  countLabel: string;
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Audit events
          </h2>
          <TBadge variant="outline" className="font-mono">
            {countLabel}
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Newest first. Every recorded decision keeps its actor, action, target,
          timestamp, and hash-chain fields.
        </p>
      </div>
      <TTable aria-label="Audit events" className="min-w-[44rem]">
        <thead>
          <tr>
            <TTh>Action</TTh>
            <TTh>Target</TTh>
            <TTh>Actor</TTh>
            <TTh>Timestamp</TTh>
            <TTh>Hashes</TTh>
          </tr>
        </thead>
        <tbody>
          {rows.map((event) => (
            <tr key={event.key}>
              <TTd>
                <span className="font-mono text-[12px]/[16px] text-neutral-900 dark:text-neutral-100">
                  {event.action}
                </span>
              </TTd>
              <TTd>
                <span
                  className="block max-w-[12rem] truncate font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
                  title={event.target}
                >
                  {event.target}
                </span>
              </TTd>
              <TTd>
                <span
                  className="block max-w-[10rem] truncate text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
                  title={event.actor}
                >
                  {event.actor}
                </span>
              </TTd>
              <TTd>
                <time
                  dateTime={event.createdAt}
                  className="font-mono text-[12px]/[16px] tabular-nums text-neutral-900/66 dark:text-neutral-100/66"
                >
                  {event.createdText}
                </time>
              </TTd>
              <TTd>
                <div className="flex min-w-0 flex-col gap-0.5 font-mono text-[12px]/[16px] leading-4">
                  <span
                    className="block max-w-[14rem] truncate text-neutral-900 dark:text-neutral-100"
                    title={event.hashTitle}
                  >
                    <span className="text-neutral-900/66 dark:text-neutral-100/66">
                      hash{" "}
                    </span>
                    {event.hash}
                  </span>
                  <span
                    className="block max-w-[14rem] truncate text-neutral-900/66 dark:text-neutral-100/66"
                    title={event.prevTitle}
                  >
                    <span>prev </span>
                    {event.prevHash}
                  </span>
                  <span
                    className="block max-w-[14rem] truncate text-neutral-900/66 dark:text-neutral-100/66"
                    title={event.stateTitle}
                  >
                    <span>state </span>
                    {event.beforeHash} → {event.afterHash}
                  </span>
                </div>
              </TTd>
            </tr>
          ))}
        </tbody>
      </TTable>
    </TCard>
  );
}
