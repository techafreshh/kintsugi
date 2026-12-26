"use client";

/**
 * tool-calls-3 — adapted for Kintsugi (source: @techa/app-ui ToolCalls3).
 * Techa side-by-side change table (before/after) with an allowlisted
 * operations fallback table.
 */
import type React from "react";
import { TBadge, TTable, TTd, TTh } from "@/components/techa/kit";

export interface ToolCalls3DiffRow {
  key: string;
  node: string;
  path: string;
  before: string;
  after: string;
}

export interface ToolCalls3OpRow {
  key: string;
  op: string;
  target: string;
  details: string;
}

export default function ToolCalls3({
  changed,
  added,
  removed,
  ops,
}: {
  changed: readonly ToolCalls3DiffRow[];
  added: readonly { key: string; node: string }[];
  removed: readonly { key: string; node: string }[];
  ops: readonly ToolCalls3OpRow[];
}): React.ReactElement {
  const diffCount = changed.length + added.length + removed.length;
  if (diffCount === 0 && ops.length === 0) {
    return (
      <p className="rounded-[var(--rb-r-sm,6px)] border border-dashed border-neutral-900/12 bg-neutral-900/3 px-3 py-3 text-pretty text-[12px]/[16px] text-neutral-900/66 dark:border-neutral-100/14 dark:bg-neutral-100/3 dark:text-neutral-100/66">
        No diff or operations were recorded for this patch.
      </p>
    );
  }
  if (diffCount > 0) {
    return (
      <div className="min-w-0 overflow-hidden rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 dark:border-neutral-100/8">
        <TTable aria-label="Patch diff">
          <thead>
            <tr>
              <TTh>Node</TTh>
              <TTh>Path</TTh>
              <TTh>Before</TTh>
              <TTh>After</TTh>
            </tr>
          </thead>
          <tbody>
            {changed.map((entry) => (
              <tr key={entry.key} className="align-top">
                <TTd className="font-mono text-[12px]/[16px] whitespace-normal break-words">
                  {entry.node}
                </TTd>
                <TTd className="font-mono text-[12px]/[16px] break-all text-neutral-900/66 whitespace-normal dark:text-neutral-100/66">
                  {entry.path}
                </TTd>
                <TTd className="whitespace-normal">
                  <code className="block max-w-96 font-mono text-[12px]/[16px] break-all whitespace-pre-wrap text-destructive-foreground">
                    {entry.before}
                  </code>
                </TTd>
                <TTd className="whitespace-normal">
                  <code className="block max-w-96 font-mono text-[12px]/[16px] break-all whitespace-pre-wrap text-success-foreground">
                    {entry.after}
                  </code>
                </TTd>
              </tr>
            ))}
            {added.map((entry) => (
              <tr key={entry.key} className="align-top">
                <TTd className="font-mono text-[12px]/[16px] whitespace-normal break-words">
                  {entry.node}
                </TTd>
                <TTd className="font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                  —
                </TTd>
                <TTd className="text-neutral-900/66 dark:text-neutral-100/66">—</TTd>
                <TTd>
                  <TBadge variant="success">Added</TBadge>
                </TTd>
              </tr>
            ))}
            {removed.map((entry) => (
              <tr key={entry.key} className="align-top">
                <TTd className="font-mono text-[12px]/[16px] whitespace-normal break-words">
                  {entry.node}
                </TTd>
                <TTd className="text-neutral-900/66 dark:text-neutral-100/66">—</TTd>
                <TTd>
                  <TBadge variant="error">Removed</TBadge>
                </TTd>
                <TTd className="text-neutral-900/66 dark:text-neutral-100/66">—</TTd>
              </tr>
            ))}
          </tbody>
        </TTable>
      </div>
    );
  }
  return (
    <div className="min-w-0 overflow-hidden rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 dark:border-neutral-100/8">
      <TTable aria-label="Patch operations">
        <thead>
          <tr>
            <TTh>Operation</TTh>
            <TTh>Target</TTh>
            <TTh>Details</TTh>
          </tr>
        </thead>
        <tbody>
          {ops.map((op) => (
            <tr key={op.key} className="align-top">
              <TTd className="font-mono text-[12px]/[16px] whitespace-normal break-words">
                {op.op}
              </TTd>
              <TTd className="font-mono text-[12px]/[16px] break-all whitespace-normal">
                {op.target}
              </TTd>
              <TTd className="font-mono text-[12px]/[16px] break-all text-neutral-900/66 whitespace-normal dark:text-neutral-100/66">
                {op.details}
              </TTd>
            </tr>
          ))}
        </tbody>
      </TTable>
    </div>
  );
}
