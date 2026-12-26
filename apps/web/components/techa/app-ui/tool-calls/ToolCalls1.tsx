"use client";

/**
 * tool-calls-1 — adapted for Kintsugi (source: @techa/app-ui ToolCalls1).
 * Techa definition-list metadata grid (label/value rows) used for diagnosis
 * confidence/model/mode/affected-nodes/rule-hits.
 */
import type React from "react";

export interface ToolCalls1Item {
  key: string;
  label: string;
  value: React.ReactNode;
  className?: string;
}

export default function ToolCalls1({
  items,
}: {
  items: readonly ToolCalls1Item[];
}): React.ReactElement {
  return (
    <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => (
        <div
          key={item.key}
          className={`flex min-w-0 flex-col gap-1 ${item.className ?? ""}`}
        >
          <dt className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
            {item.label}
          </dt>
          <dd className="min-w-0 break-words text-[13px]/[18px] text-neutral-900 dark:text-neutral-100">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
