"use client";

/**
 * integrations-2 — adapted for Kintsugi (source: @techa/app-ui Integrations2).
 * Techa connected-integration card: status badges, title/URL, scope notice,
 * metadata, feedback, sub-controls, and an action footer with pending label.
 */
import type React from "react";
import { TAlert, TBadge, TCard, TButton } from "@/components/techa/kit";

export interface Integrations2Action {
  key: string;
  label: string;
  tone: "outline" | "danger";
  disabled: boolean;
  onClick: () => void;
}

export default function Integrations2({
  badges,
  title,
  subtitle,
  scopeNotice,
  meta,
  feedback,
  actions,
  pendingLabel,
  emptyActionsMessage,
  suppressActions,
  busy,
  children,
}: {
  badges: React.ReactNode;
  title: string;
  subtitle: string;
  scopeNotice?: { title: string; description: string } | null;
  meta: React.ReactNode;
  feedback?: React.ReactNode;
  actions: readonly Integrations2Action[];
  pendingLabel: string | null;
  emptyActionsMessage: string;
  suppressActions: boolean;
  busy: boolean;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <TCard aria-busy={busy || undefined}>
      <div className="flex min-w-0 flex-col gap-2 border-b border-neutral-900/8 px-4 py-3.5 dark:border-neutral-100/8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">{badges}</div>
        <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] break-words text-neutral-900 dark:text-neutral-100">
          {title}
        </h2>
        <p className="font-mono text-[12px]/[16px] break-all text-neutral-900/66 dark:text-neutral-100/66">
          {subtitle}
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-3 px-4 py-3.5">
        {scopeNotice !== undefined && scopeNotice !== null ? (
          <TAlert variant="warning" title={scopeNotice.title}>
            <p className="break-words text-pretty">{scopeNotice.description}</p>
          </TAlert>
        ) : null}
        {meta}
        {feedback}
        {children}
      </div>
      {suppressActions ? null : (
        <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-neutral-900/8 px-4 py-3 dark:border-neutral-100/8">
          {actions.length > 0 ? (
            <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              {actions.map((action) => (
                <TButton
                  key={action.key}
                  variant="outline"
                  size="sm"
                  className={
                    action.tone === "danger"
                      ? "w-full !text-destructive-foreground sm:w-auto"
                      : "w-full sm:w-auto"
                  }
                  disabled={action.disabled}
                  onClick={action.onClick}
                >
                  {action.label}
                </TButton>
              ))}
              {pendingLabel !== null ? (
                <span
                  aria-live="polite"
                  className="text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
                >
                  {pendingLabel}
                </span>
              ) : null}
            </div>
          ) : (
            <p className="text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66">
              {emptyActionsMessage}
            </p>
          )}
        </div>
      )}
    </TCard>
  );
}
