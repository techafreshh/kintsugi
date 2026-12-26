"use client";

/**
 * hero-section-43 — adapted for Kintsugi (source: @techa/blocks HeroSection43).
 * Techa split hero reused for the public landing: badge, headline, copy,
 * neutral CTAs (14px labels), and a CSS-only repair-pipeline panel in place of
 * remote demo imagery.
 */
import Link from "next/link";
import type React from "react";
import { TBadge, buttonClass } from "@/components/techa/kit";

const PIPELINE = [
  { stage: "detect", label: "Error hook", detail: "401 unauthorized payload", tone: "error" },
  { stage: "diagnose", label: "Diagnosis", detail: "credential_or_permission", tone: "warning" },
  { stage: "patch", label: "Patch", detail: "set_expression · HTTP Request", tone: "info" },
  { stage: "replay", label: "Replay", detail: "5 assertions · passed", tone: "success" },
  { stage: "verify", label: "Verified", detail: "MTTR 14m · audit chained", tone: "success" },
] as const;

const TONE_CLASS: Record<string, string> = {
  error: "bg-destructive/12 text-destructive-foreground",
  warning: "bg-warning/12 text-warning-foreground",
  info: "bg-info/12 text-info-foreground",
  success: "bg-success/12 text-success-foreground",
};

export default function HeroSection43({
  badge,
  title,
  description,
  primaryHref,
  primaryLabel,
  secondaryHref,
  secondaryLabel,
}: {
  badge: string;
  title: string;
  description: string;
  primaryHref: string;
  primaryLabel: string;
  secondaryHref: string;
  secondaryLabel: string;
}): React.ReactElement {
  return (
    <section
      aria-labelledby="landing-heading"
      className="relative w-full overflow-hidden border-b border-neutral-900/8 bg-white py-10 text-neutral-900 dark:border-neutral-100/8 dark:bg-neutral-950 dark:text-neutral-100 sm:py-14 lg:py-20"
    >
      <div className="mx-auto grid w-full max-w-[1400px] min-w-0 gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:items-center lg:gap-12 lg:px-8">
        <div className="flex min-w-0 flex-col items-start gap-4">
          <TBadge variant="outline" className="font-mono">
            {badge}
          </TBadge>
          <h1
            id="landing-heading"
            className="max-w-3xl text-balance text-[32px]/[38px] font-[450] tracking-[-0.025em] sm:text-[42px]/[48px] lg:text-[48px]/[54px]"
          >
            {title}
          </h1>
          <p className="max-w-xl text-pretty text-[15px]/[24px] text-neutral-900/66 dark:text-neutral-100/66">
            {description}
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link href={primaryHref} className={buttonClass("primary", "md")}>
              {primaryLabel}
            </Link>
            <Link href={secondaryHref} className={buttonClass("outline", "md")}>
              {secondaryLabel}
            </Link>
          </div>
          <p className="text-pretty text-[12px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
            Self-repairing agent for n8n · evidence, replay, and an audit trail
            for every repair.
          </p>
        </div>

        <div
          aria-hidden="true"
          className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-lg,10px)] border border-neutral-900/10 bg-neutral-900/2 p-4 dark:border-neutral-100/14 dark:bg-neutral-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px]/[16px] font-[450] text-neutral-900/66 dark:text-neutral-100/66">
              Repair pipeline
            </span>
            <span className="font-mono text-[11px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              tenant · demo
            </span>
          </div>
          <ul className="flex min-w-0 flex-col gap-1.5">
            {PIPELINE.map((row) => (
              <li
                key={row.stage}
                className="flex min-w-0 items-center justify-between gap-3 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-white px-3 py-2 dark:border-neutral-100/8 dark:bg-neutral-950"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="text-[13px]/[18px] font-[450]">
                    {row.label}
                  </span>
                  <span className="font-mono text-[11px]/[16px] break-all text-neutral-900/66 dark:text-neutral-100/66">
                    {row.detail}
                  </span>
                </span>
                <span
                  className={`inline-flex h-5 shrink-0 items-center rounded-[var(--rb-r-xs,4px)] px-1.5 font-mono text-[11px]/[16px] ${TONE_CLASS[row.tone] ?? ""}`}
                >
                  {row.stage}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
