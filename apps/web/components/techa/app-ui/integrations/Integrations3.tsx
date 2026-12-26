"use client";

/**
 * integrations-3 — adapted for Kintsugi (source: @techa/app-ui Integrations3).
 * Techa API-key credential surface: one-time banner, hook URL + secret rows
 * with copy actions, and the shared installer/test-failure children.
 */
import type React from "react";
import { TAlert, TButton } from "@/components/techa/kit";

export default function Integrations3({
  hookUrl,
  webhookSecret,
  copyStatus,
  onCopyHookUrl,
  onCopySecret,
  children,
}: {
  hookUrl: string;
  webhookSecret: string;
  copyStatus: string | null;
  onCopyHookUrl: () => void;
  onCopySecret: () => void;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <TAlert variant="info" title="Save these credentials now">
        <p className="text-pretty">
          The hook URL and webhook secret are shown once. They are not
          retrievable after this dialog closes or the page reloads, and the
          secret is never stored in plaintext on the server.
        </p>
      </TAlert>

      <section className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/2 p-3 dark:border-neutral-100/8 dark:bg-neutral-100/2">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
            Hook URL
          </h3>
          <TButton
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={onCopyHookUrl}
          >
            Copy hook URL
          </TButton>
        </div>
        <code
          translate="no"
          className="block min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-white px-2 py-1.5 font-mono text-[12px]/[16px] break-all whitespace-pre-wrap text-neutral-900 dark:border-neutral-100/8 dark:bg-neutral-900 dark:text-neutral-100"
        >
          {hookUrl}
        </code>
      </section>

      <section className="flex min-w-0 flex-col gap-2 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/2 p-3 dark:border-neutral-100/8 dark:bg-neutral-100/2">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
            Webhook secret
          </h3>
          <TButton
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={onCopySecret}
          >
            Copy webhook secret
          </TButton>
        </div>
        <code
          translate="no"
          className="block min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-white px-2 py-1.5 font-mono text-[12px]/[16px] break-all whitespace-pre-wrap text-neutral-900 dark:border-neutral-100/8 dark:bg-neutral-900 dark:text-neutral-100"
        >
          {webhookSecret}
        </code>
      </section>

      <p
        aria-live="polite"
        role="status"
        className="min-h-4 text-pretty text-[12px]/[16px] text-neutral-900/66 dark:text-neutral-100/66"
      >
        {copyStatus}
      </p>

      {children}
    </div>
  );
}
