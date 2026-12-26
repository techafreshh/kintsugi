"use client";

/**
 * agent-activity-4 — adapted for Kintsugi (source: @techa/app-ui AgentActivity4).
 * Techa run-history table reused as the failure execution timeline
 * (node, status badge, item counts, and inline error message).
 */
import type React from "react";
import type { TBadgeVariant } from "@/components/techa/kit";
import { TBadge, TCard, TTable, TTd, TTh } from "@/components/techa/kit";

export interface AgentActivity4Node {
  key: string;
  name: string;
  type: string;
  statusLabel: string;
  statusTone: TBadgeVariant;
  errorMessage: string | null;
  itemsIn: number;
  itemsOut: number;
}

export default function AgentActivity4({
  nodes,
}: {
  nodes: readonly AgentActivity4Node[];
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Execution timeline
          </h2>
          <TBadge variant="outline" className="font-mono">
            {nodes.length} nodes
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Redacted node-by-node execution order from the failing run.
        </p>
      </div>
      {nodes.length === 0 ? (
        <div className="flex flex-col items-start gap-1.5 px-4 py-4">
          <TBadge variant="secondary">Empty</TBadge>
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            No timeline was captured for this failure.
          </p>
        </div>
      ) : (
        <TTable aria-label="Execution timeline">
          <thead>
            <tr>
              <TTh>Node</TTh>
              <TTh>Status</TTh>
              <TTh className="text-right">In</TTh>
              <TTh className="text-right">Out</TTh>
            </tr>
          </thead>
          <tbody>
            {nodes.map((node) => (
              <tr key={node.key} className="align-top">
                <TTd className="whitespace-normal">
                  <span className="block break-words font-[450] text-neutral-900 dark:text-neutral-100">
                    {node.name}
                  </span>
                  <span className="block break-words font-mono text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                    {node.type}
                  </span>
                  {node.errorMessage !== null ? (
                    <span className="mt-1 block text-[12px]/[16px] break-words whitespace-pre-wrap text-destructive-foreground">
                      {node.errorMessage}
                    </span>
                  ) : null}
                </TTd>
                <TTd className="whitespace-nowrap">
                  <TBadge variant={node.statusTone} className="font-mono">
                    {node.statusLabel}
                  </TBadge>
                </TTd>
                <TTd className="text-right font-mono text-[12px]/[16px] tabular-nums">
                  {node.itemsIn}
                </TTd>
                <TTd className="text-right font-mono text-[12px]/[16px] tabular-nums">
                  {node.itemsOut}
                </TTd>
              </tr>
            ))}
          </tbody>
        </TTable>
      )}
    </TCard>
  );
}
