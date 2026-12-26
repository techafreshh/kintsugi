"use client";

/**
 * app-dialog-6 — adapted for Kintsugi (source: @techa/app-ui AppDialog6).
 * Techa evidence-details panel: kind badge, node, path, and quote pointer
 * list with an empty state.
 */
import type React from "react";
import { TBadge } from "@/components/techa/kit";

export interface AppDialog6Evidence {
  kind: string;
  node: string | null;
  path: string;
  quote: string;
}

export default function AppDialog6({
  evidence,
}: {
  evidence: readonly AppDialog6Evidence[];
}): React.ReactElement {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
        <h3 className="text-[14px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
          Evidence
        </h3>
        <TBadge variant="outline" className="font-mono">
          {evidence.length}
        </TBadge>
      </div>
      {evidence.length === 0 ? (
        <p className="rounded-[var(--rb-r-sm,6px)] border border-dashed border-neutral-900/12 bg-neutral-900/3 px-3 py-3 text-pretty text-[12px]/[16px] text-neutral-900/66 dark:border-neutral-100/14 dark:bg-neutral-100/3 dark:text-neutral-100/66">
          No evidence pointers recorded for this diagnosis.
        </p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-2">
          {evidence.map((pointer, index) => (
            <li
              key={`${pointer.kind}-${pointer.path}-${index}`}
              className="min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/2 p-3 dark:border-neutral-100/8 dark:bg-neutral-100/2"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <TBadge variant="outline" className="max-w-full break-all font-mono">
                  {pointer.kind}
                </TBadge>
                <span className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
                  Node
                </span>
                <span className="min-w-0 font-mono text-[12px]/[16px] break-all text-neutral-900 dark:text-neutral-100">
                  {pointer.node ?? "—"}
                </span>
              </div>
              <dl className="mt-2.5 grid min-w-0 grid-cols-1 gap-2">
                <div className="min-w-0">
                  <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Path
                  </dt>
                  <dd className="mt-0.5 font-mono text-[12px]/[16px] break-all text-neutral-900 dark:text-neutral-100">
                    {pointer.path === "" ? "—" : pointer.path}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
                    Quote
                  </dt>
                  <dd className="mt-0.5 font-mono text-[12px]/[16px] break-words whitespace-pre-wrap text-neutral-900 dark:text-neutral-100">
                    {pointer.quote === "" ? "—" : pointer.quote}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
