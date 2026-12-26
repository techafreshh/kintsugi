"use client";

/**
 * notifications-3 — adapted for Kintsugi (source: @techa/app-ui Notifications3).
 * Techa notification-preferences card reused for audit-log + channel state.
 */
import Link from "next/link";
import type React from "react";
import type { TBadgeVariant } from "@/components/techa/kit";
import { TBadge, TCard, buttonClass } from "@/components/techa/kit";

export interface Notifications3Channel {
  name: string;
  label: string;
  enabled: boolean;
  tone: TBadgeVariant;
}

export default function Notifications3({
  auditLogEnabled,
  channels,
}: {
  auditLogEnabled: boolean;
  channels: readonly Notifications3Channel[];
}): React.ReactElement {
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 px-4 py-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Notification channels
          </h2>
          <TBadge variant="success">Audit log on</TBadge>
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Where repair decisions and lifecycle transitions are recorded for
          this workspace.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-4 px-4 pb-3.5">
        <div className="min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-[14px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
              Audit log
            </h3>
            <TBadge variant={auditLogEnabled ? "success" : "secondary"}>
              {auditLogEnabled ? "Always on" : "Disabled"}
            </TBadge>
          </div>
          <p className="mt-1 text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
            Every capture, diagnosis, patch, approval, publish, rollback, and
            verification writes an append-only hash-chained audit event.
          </p>
          <Link
            href="/audit"
            className={buttonClass("outline", "sm", "mt-3 w-full sm:w-auto")}
          >
            Open audit log
          </Link>
        </div>
        <div className="min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-[14px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
              Outbound channels
            </h3>
            <TBadge variant="secondary">
              {channels.length === 0
                ? "No outbound channels"
                : String(channels.length)}
            </TBadge>
          </div>
          {channels.length === 0 ? (
            <p className="mt-1 text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
              This deployment has no outbound notification channels configured.
              Operators review decisions on the Audit screen; no email, chat,
              or webhook delivery is enabled.
            </p>
          ) : (
            <ul
              className="mt-2 flex min-w-0 flex-col gap-1.5"
              aria-label="Outbound notification channels"
            >
              {channels.map((channel) => (
                <li
                  key={channel.name}
                  className="flex min-w-0 flex-wrap items-center gap-2"
                >
                  <span
                    translate="no"
                    className="min-w-0 text-[13px]/[18px] break-words text-neutral-900 dark:text-neutral-100"
                  >
                    {channel.label}
                  </span>
                  <TBadge variant={channel.tone} className="font-mono">
                    {channel.enabled ? "enabled" : "disabled"}
                  </TBadge>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </TCard>
  );
}
