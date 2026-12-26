"use client";

/**
 * file-manager-2 — adapted for Kintsugi (source: @techa/app-ui FileManager2).
 * Techa file-list panel reused for stored failure artifacts: label, id, and
 * authenticated stream link.
 */
import type React from "react";
import { TBadge, TCard, buttonClass } from "@/components/techa/kit";

export interface FileManager2Artifact {
  id: string;
  label: string;
  href: string;
}

export default function FileManager2({
  artifacts,
}: {
  artifacts: readonly FileManager2Artifact[];
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Artifacts
          </h2>
          <TBadge variant="outline" className="font-mono">
            {artifacts.length} artifacts
          </TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Stored failure, replay log, execution, workflow, and snapshot
          artifacts streamed through tenant-scoped authenticated links.
        </p>
      </div>
      {artifacts.length === 0 ? (
        <div className="flex flex-col items-start gap-1.5 px-4 py-4">
          <TBadge variant="secondary">Empty</TBadge>
          <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            No artifacts were stored for this failure.
          </p>
        </div>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-neutral-900/8 dark:divide-neutral-100/8">
          {artifacts.map((artifact) => (
            <li
              key={artifact.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-[14px]/[18px] font-[450] break-words text-neutral-900 dark:text-neutral-100">
                  {artifact.label}
                </span>
                <span className="font-mono text-[12px]/[16px] break-all text-neutral-900/66 dark:text-neutral-100/66">
                  {artifact.id}
                </span>
              </div>
              <a
                href={artifact.href}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass("outline", "sm")}
              >
                View artifact
              </a>
            </li>
          ))}
        </ul>
      )}
    </TCard>
  );
}
